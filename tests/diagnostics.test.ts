import { describe, expect, it } from 'vitest'
import {
  applyCaseIntegrityWarnings,
  assessCaseReadiness,
  resolveDiagnosticAnalysisStatus,
} from '../src/diagnostics/completeness'
import {
  markExactDuplicates,
  inspectDiagnosticFile,
  recognizeDiagnosticKind,
  recognizeDiagnosticSource,
  uniqueDiagnosticRelativePaths,
} from '../src/diagnostics/fileRecognition'
import type { DiagnosticSource } from '../src/diagnostics/types'

const source = (name: string, size = 100): DiagnosticSource =>
  recognizeDiagnosticSource({ name, size, relativePath: name })

describe('故障案例文件识别', () => {
  it('为同名单选文件分配不与既有来源冲突的相对路径', () => {
    const name = 'BZ21 2 2025-09-20 21#45#27 0x0081.flt'
    expect(uniqueDiagnosticRelativePaths([{ name }, { name }])).toEqual([
      name,
      `导入项 2/${name}`,
    ])
    expect(uniqueDiagnosticRelativePaths([{ name }], [name])).toEqual([
      `导入项 2/${name}`,
    ])
  })

  it.each([
    ['x.flt', 'observer-fault'],
    ['inu_v2.0.dev', 'observer-device-definition'],
    ['symbols.xml', 'bachmann-symbols'],
    ['Alarm_2026-04-22-13-21-55_3.bin', 'bachmann-alarm'],
    ['State_2026-04-22-13-21-55_4.bin', 'bachmann-state'],
    ['Pitch_2026-04-22-13-21-55_5.bin', 'bachmann-pitch'],
    ['Trip_2026-04-22-13-21-55_6.bin', 'bachmann-trip'],
    ['Stats_2026-04-22-13-21-55_7.bin', 'bachmann-stats'],
    ['alarmlog.html', 'bachmann-converted-log'],
    ['TripLog', 'bachmann-converted-log'],
    ['beforefault015_2026-08-02-22-14-32.csv', 'scada-before-fault'],
  ] as const)('识别 %s', (name, kind) => {
    expect(recognizeDiagnosticKind({ name, size: 100 })).toBe(kind)
  })

  it('不把任意 CSV 猜成 SCADA 文件', () => {
    expect(recognizeDiagnosticKind({ name: 'random.csv', size: 10, textHead: 'a,b,c' })).toBe('unknown')
  })

  it('只有明确的 FastFools QLI 数据区才识别为缓存', () => {
    expect(recognizeDiagnosticKind({
      name: 'ITEM_HISTORY.qli', size: 100,
      textHead: '@FIELDS\nITEM_VALUE,SAMPLE_TIME,NAME\n@ITEM_HISTORY',
    })).toBe('history-cache')
    expect(recognizeDiagnosticKind({
      name: 'unknown.qli', size: 100, textHead: '@FIELDS\nOTHER',
    })).toBe('unknown')
  })

  it('空文件作为错误证据保留', () => {
    const result = recognizeDiagnosticSource({ name: 'x.flt', size: 0 })
    expect(result.kind).toBe('observer-fault')
    expect(result.qualities).toContainEqual(expect.objectContaining({ code: 'empty-file', severity: 'error' }))
  })

  it('单个文件读取失败不会让该来源伪装成可分析资料', async () => {
    const source = await inspectDiagnosticFile({
      name: 'beforefault015_2026-08-02-22-14-32.csv',
      size: 100,
      lastModified: 0,
      arrayBuffer: async () => { throw new Error('模拟浏览器读取失败') },
    }, '现场/BZ15.csv')
    expect(source).toMatchObject({ kind: 'scada-before-fault', analysisStatus: 'failed' })
    expect(source.qualities).toContainEqual(expect.objectContaining({
      code: 'source-read-failed', severity: 'error', message: expect.stringContaining('模拟浏览器读取失败'),
    }))
  })

  it('内容哈希失败只取消精确去重，不否定仍可读取的资料', async () => {
    const result = await inspectDiagnosticFile({
      name: 'beforefault015_2026-08-02-22-14-32.csv',
      size: 100,
      lastModified: 0,
      arrayBuffer: async () => new TextEncoder().encode('采样时间,x\n2026-08-02 22:14:32,1').buffer,
    }, '现场/BZ15.csv', async () => { throw new Error('模拟内容指纹不可用') })
    expect(result.analysisStatus).toBeUndefined()
    expect(result.sha256).toBeUndefined()
    expect(result.qualities).toContainEqual(expect.objectContaining({
      code: 'content-hash-unavailable', severity: 'warning', message: expect.stringContaining('模拟内容指纹不可用'),
    }))
    expect(markExactDuplicates([result, { ...result, relativePath: '现场/BZ15-副本.csv' }])
      .some((source) => source.qualities.some((quality) => quality.code === 'duplicate'))).toBe(false)
  })

  it('只有内容哈希相同才标记精确重复', () => {
    const first = { ...source('a.flt'), sha256: 'same' }
    const second = { ...source('renamed.flt'), sha256: 'same' }
    const [kept, duplicate] = markExactDuplicates([first, second])
    expect(kept.qualities.some((quality) => quality.code === 'duplicate')).toBe(false)
    expect(duplicate.qualities).toContainEqual(expect.objectContaining({ code: 'duplicate' }))
  })
})

describe('案例资料完整性', () => {
  it('只有 SCADA 时降低置信度并要求主控报警记录', () => {
    const readiness = assessCaseReadiness([source('beforefault015_2026-08-02-22-14-32.csv')])
    expect(readiness.confidence).toBe('low')
    expect(readiness.capabilities.join(' ')).toContain('粗筛')
    expect(readiness.requests.map((item) => item.id)).toContain('need-alarm')
  })

  it('有 flt 无 dev 时只允许解释文件头并明确补数', () => {
    const readiness = assessCaseReadiness([source('BZ21 2 2025-09-20 21#45#27 0x0081.flt')])
    expect(readiness.capabilities.join(' ')).toContain('原始地址')
    const request = readiness.requests.find((item) => item.id === 'need-observer-dev')
    expect(request?.method).toContain('devices')
    expect(request?.impact).toBe('high')
  })

  it('有错误或未确认匹配的 dev 时仍要求严格匹配定义', () => {
    const flt = { ...source('x.flt'), observerDeviceId: 'inu_v2.0', observerDefinitionMatched: false }
    const dev = source('afe_v2.0.dev')
    const readiness = assessCaseReadiness([flt, dev])
    expect(readiness.capabilities.join(' ')).toContain('原始地址')
    expect(readiness.requests.find((item) => item.id === 'need-observer-dev')?.gap).toContain('未与对应')
    expect(readiness.confidence).toBe('very-low')
  })

  it('设备 ID 严格匹配但部分地址未映射时保留已定义通道能力', () => {
    const flt = {
      ...source('x.flt'),
      observerDeviceId: 'inu_v2.0',
      observerProfileId: 'longyuan-gen3-v231',
      observerDefinitionMatched: true,
      observerUnmappedChannelCount: 1,
    }
    const readiness = assessCaseReadiness([flt])
    expect(readiness.capabilities.join(' ')).toContain('当前内置设备档案')
    expect(readiness.requests.map((item) => item.id)).not.toContain('need-observer-dev')
    expect(readiness.requests.find((item) => item.id === 'need-observer-channel-coverage')?.available).toContain('1 个')
  })

  it('互补证据齐全时提高置信度且不再请求必需定义', () => {
    const readiness = assessCaseReadiness([
      source('beforefault015_2026-08-02-22-14-32.csv'),
      source('Alarm_2026-04-22-13-21-55_3.bin'),
      source('State_2026-04-22-13-21-55_4.bin'),
      source('symbols.xml'),
      source('x.flt'),
      source('inu_v2.0.dev'),
      source('FastFools-history.csv'),
    ])
    expect(readiness.confidence).toBe('high')
    expect(readiness.requests.map((item) => item.id)).not.toContain('need-observer-dev')
    expect(readiness.requests.map((item) => item.id)).not.toContain('need-alarm')
  })

  it('收到但尚未解析或解析失败的文件不虚高诊断置信度', () => {
    const pendingScada = { ...source('beforefault015_2026-08-02-22-14-32.csv'), analysisStatus: 'pending' as const }
    const failedAlarm = { ...source('Alarm_2026-04-22-13-21-55_3.bin'), analysisStatus: 'failed' as const }
    const readiness = assessCaseReadiness([pendingScada, failedAlarm])
    expect(readiness.confidence).toBe('very-low')
    expect(readiness.capabilities).toEqual([])
    expect(readiness.received).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'scada-before-fault', summary: expect.stringContaining('尚不可用于分析') }),
      expect.objectContaining({ kind: 'bachmann-alarm', summary: expect.stringContaining('尚不可用于分析') }),
    ]))
    expect(readiness.requests.map((item) => item.id)).toContain('need-alarm')
  })

  it('收到但解析失败的 dev 不会被描述成没有提供文件', () => {
    const flt = { ...source('x.flt'), observerDeviceId: 'inu_v2.0', observerDefinitionMatched: false }
    const failedDev = { ...source('inu_v2.0.dev'), analysisStatus: 'failed' as const }
    const readiness = assessCaseReadiness([flt, failedDev])
    expect(readiness.requests.find((item) => item.id === 'need-observer-dev')?.gap).toContain('已收到 .dev')
    expect(readiness.requests.find((item) => item.id === 'need-observer-dev')?.gap).not.toContain('没有提供任何')
  })

  it('已转换日志尚未进入严格解析时不冒充主控 Alarm 顺序', () => {
    const readiness = assessCaseReadiness([source('alarmlog.html')])
    expect(readiness.capabilities.join(' ')).not.toContain('首发报警')
    expect(readiness.requests.map((item) => item.id)).toContain('need-alarm')
  })

  it('精确重复文件会显示为已收到但不重复增加可用证据', () => {
    const first = source('beforefault015_2026-08-02-22-14-32.csv')
    const duplicate = {
      ...source('beforefault016_2026-08-02-22-14-32.csv'),
      qualities: [{ code: 'duplicate' as const, severity: 'warning' as const, message: '重复' }],
    }
    const readiness = assessCaseReadiness([first, duplicate])
    expect(readiness.received[0]).toMatchObject({ count: 2 })
    expect(readiness.received[0].summary).toContain('1 个尚不可用于分析')
    expect(readiness.confidence).toBe('low')
  })

  it('跨风机或故障标记冲突时不把互补来源合并为中等置信案例', () => {
    const readiness = assessCaseReadiness([
      source('beforefault015_2026-08-02-22-14-32.csv'),
      source('BZ21 2 2025-09-20 21#45#27 0x0081.flt'),
      source('inu_v2.0.dev'),
    ])
    const guarded = applyCaseIntegrityWarnings(readiness, [{
      code: 'case-turbine-conflict',
      severity: 'error',
      sourceIds: ['scada', 'observer'],
      message: '故障标记涉及多个风机（BZ15、BZ21）。',
    }])
    expect(guarded.confidence).toBe('very-low')
    expect(guarded.confidenceReason).toContain('不能作为同一次故障')
  })

  it('逐文件解析状态只有明确成功或失败才离开 pending', () => {
    const scada = source('beforefault015_2026-08-02-22-14-32.csv')
    expect(resolveDiagnosticAnalysisStatus(scada, new Set(), new Set())).toBe('pending')
    expect(resolveDiagnosticAnalysisStatus(scada, new Set([scada.relativePath]), new Set())).toBe('parsed')
    expect(resolveDiagnosticAnalysisStatus(scada, new Set(), new Set([scada.relativePath]))).toBe('failed')

    const duplicate = { ...scada, qualities: [{ code: 'duplicate' as const, severity: 'warning' as const, message: '重复' }] }
    expect(resolveDiagnosticAnalysisStatus(duplicate, new Set(), new Set())).toBe('failed')
  })
})
