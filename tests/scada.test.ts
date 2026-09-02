import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ScadaParseError,
  parseScadaBeforeFault,
  parseScadaCsvRows,
  scadaPhaseImbalance,
} from '../src/diagnostics/scada'

function csv(options: { metadata?: boolean; events?: boolean; minute?: boolean } = {}): Uint8Array {
  const metadata = options.metadata !== false
  const events = options.events !== false
  const minute = options.minute === true
  const lines = [
    ...(metadata ? [
      '"报表名称：","风机故障前后5分钟数据报表"',
      '""',
      '"故障时刻：","2026-08-02 22:14:32"',
      '"故障风机：","BZ15"',
      '""',
    ] : []),
    '"采样时间","风机状态","l1电压（V）","l2电压（V）","l3电压（V）"',
    `${minute ? '2026/8/2 22:14' : '"2026-08-02 22:14:30"'},3,399,400,401`,
    `${minute ? '2026/8/2 22:14' : '"2026-08-02 22:14:31"'},3,398,,402`,
    `${minute ? '2026/8/2 22:14' : '"2026-08-02 22:14:32"'},3,397,bad,403`,
    ...(events ? [
      '" "',
      '"报警时间","风机号","名称","刹车等级","item名称"',
      '"2026-08-02 22:10:21","BZ15","中控停机","RN正常停机","INS015.UNIT.A_ScadaStop"',
    ] : []),
  ]
  return new TextEncoder().encode(lines.join('\r\n'))
}

describe('SCADA CSV 语法', () => {
  it('支持引号内逗号、双引号与换行并保留源行号', () => {
    const rows = parseScadaCsvRows('a,"b,b","c""d"\r\n1,"two\nlines",3')
    expect(rows).toEqual([
      { cells: ['a', 'b,b', 'c"d'], sourceRow: 1 },
      { cells: ['1', 'two\nlines', '3'], sourceRow: 2 },
    ])
  })

  it('拒绝未闭合引号', () => {
    expect(() => parseScadaCsvRows('a,"broken')).toThrowError(ScadaParseError)
  })
})

describe('SCADA 故障五分钟解析', () => {
  it('解析元数据、趋势、单位、报警和故障标记', () => {
    const file = parseScadaBeforeFault(csv(), 'beforefault015_2026-08-02-22-14-32.csv')
    expect(file).toMatchObject({
      encoding: 'UTF-8',
      turbine: 'BZ15',
      metadata: { reportName: '风机故障前后5分钟数据报表', turbine: 'BZ15' },
      faultMarker: { source: 'metadata', sampleIndex: 2, exactSample: true },
    })
    expect(file.trend.headerRow).toBe(6)
    expect(file.trend.timestamps).toHaveLength(3)
    expect(file.trend.samplePeriodMs).toBe(1_000)
    expect(file.trend.sourceRows).toEqual(Uint32Array.from([7, 8, 9]))
    expect(file.trend.columns[1]).toMatchObject({ name: 'l1电压', unit: 'V', minimum: 397, maximum: 399 })
    expect(file.trend.columns[2].missingCount).toBe(1)
    expect(file.trend.columns[2].invalidCount).toBe(1)
    expect(file.eventSection?.events[0]).toMatchObject({
      sourceRow: 12,
      turbine: 'BZ15',
      name: '中控停机',
      brakeLevel: 'RN正常停机',
      itemName: 'INS015.UNIT.A_ScadaStop',
    })
    expect(file.qualities.map((quality) => quality.code)).toEqual(
      expect.arrayContaining(['valid', 'missing-value', 'nonnumeric-value']),
    )
    expect(scadaPhaseImbalance(file, 'voltage')).toMatchObject({ atSample: 0, sourceRow: 7 })
  })

  it('分钟级旧文件不伪造逐行秒时刻', () => {
    const file = parseScadaBeforeFault(csv({ minute: true }), 'beforefault015_2026-08-02-22-14-32.csv')
    expect(file.trend.samplePeriodMs).toBeUndefined()
    expect(file.trend.samplePeriodVerified).toBe(false)
    expect(file.trend.timestamps.every((time) => time.precisionMs === 60_000)).toBe(true)
    expect(file.faultMarker).toMatchObject({ source: 'metadata', sampleIndex: 2, exactSample: false })
    expect(file.qualities).toContainEqual(expect.objectContaining({ code: 'sampling-uncertain' }))
  })

  it('缺少元数据和报警区时保留趋势并明确质量边界', () => {
    const file = parseScadaBeforeFault(
      csv({ metadata: false, events: false }),
      'beforefault015_2026-08-02-22-14-32.csv',
    )
    expect(file.metadata.faultTime).toBeUndefined()
    expect(file.faultMarker).toMatchObject({ source: 'file-name-clue', sampleIndex: 2, exactSample: true })
    expect(file.eventSection).toBeUndefined()
    expect(file.qualities.map((quality) => quality.code)).toEqual(
      expect.arrayContaining(['metadata-missing', 'event-section-missing']),
    )
  })

  it.each([
    [new Uint8Array(), 'empty-file'],
    [new TextEncoder().encode('a,b\n1,2'), 'unsupported-format'],
    [new TextEncoder().encode('采样时间,风机状态,x\n2026-01-01 00:00:00,3'), 'column-mismatch'],
    [new TextEncoder().encode('采样时间,风机状态,x\n2026-02-30 00:00:00,3,1'), 'invalid-timestamp'],
  ] as const)('损坏或不兼容文件安全失败 %#', (bytes, code) => {
    try {
      parseScadaBeforeFault(bytes, 'beforefault001_2026-01-01-00-00-00.csv')
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(ScadaParseError)
      expect((error as ScadaParseError).code).toBe(code)
    }
  })
})

const realBz15 = 'E:\\Monstx\\Desktop\\故障数据\\2026.08.03-BZ15变频器PDP故障\\beforefault015_2026-08-02-22-14-32.csv'
const realHg06 = 'E:\\Monstx\\Desktop\\故障数据\\HG06\\beforefault006_2018-07-19-12-45-10.csv'
const realXz28 = 'E:\\Monstx\\Desktop\\故障数据\\2026.04.26-XZ28变桨\\beforefault028_2026-04-28-17-42-24.csv'
const realGbk = 'E:\\Monstx\\Desktop\\故障数据\\2025.11.07-BZ20偏航误动作\\故障5分钟\\beforefault020_2025-08-14-22-39-56.csv'
const realDirect = 'E:\\Monstx\\Desktop\\故障数据\\2025.11.07-BZ20偏航误动作\\故障5分钟\\beforefault020_2025-11-03-02-16-16.csv'

describe.runIf(existsSync(realBz15))('真实 SCADA BZ15 黄金样本', () => {
  it('保留 601 秒趋势、49 列、故障点和事件证据', () => {
    const file = parseScadaBeforeFault(readFileSync(realBz15), realBz15)
    expect(file).toMatchObject({ encoding: 'UTF-8', turbine: 'BZ15' })
    expect(file.trend.timestamps).toHaveLength(601)
    expect(file.trend.columns).toHaveLength(48)
    expect(file.trend.samplePeriodMs).toBe(1_000)
    expect(file.trend.startTime?.canonical).toBe('2026-08-02T22:04:32')
    expect(file.trend.endTime?.canonical).toBe('2026-08-02T22:14:32')
    expect(file.faultMarker).toMatchObject({ sampleIndex: 600, exactSample: true })
    expect(file.eventSection?.events.length).toBe(31)
    expect(file.eventSection?.events[0]).toMatchObject({
      sourceRow: 610,
      time: { canonical: '2026-08-02T22:06:00' },
      itemName: 'INS015.UNIT.A_PcsErrorInuOutOfRange',
    })
  })
})

describe.runIf(existsSync(realHg06) && existsSync(realXz28))('真实 SCADA 跨年份与风场样本', () => {
  it('HG06 和 XZ28 使用相同结构但保留各自事件语义', () => {
    const hg = parseScadaBeforeFault(readFileSync(realHg06), realHg06)
    const xz = parseScadaBeforeFault(readFileSync(realXz28), realXz28)
    expect(hg).toMatchObject({ turbine: 'HG06', encoding: 'UTF-8' })
    expect(hg.trend.timestamps).toHaveLength(601)
    expect(hg.eventSection?.events[0].name).toBe('发电状态下并网开关跳闸')
    expect(xz).toMatchObject({ turbine: 'XZ28', encoding: 'UTF-8' })
    expect(xz.trend.timestamps).toHaveLength(601)
    expect(xz.eventSection?.events[0]).toMatchObject({ name: '脱网时转矩过低', brakeLevel: 'RM' })
  })
})

describe.runIf(existsSync(realGbk) && existsSync(realDirect))('真实 SCADA GBK 旧格式样本', () => {
  it('无损解码 GB18030 并保留分钟级时间证据', () => {
    const file = parseScadaBeforeFault(readFileSync(realGbk), realGbk)
    expect(file.encoding).toBe('GB18030')
    expect(file.trend.timestamps).toHaveLength(601)
    expect(file.trend.samplePeriodMs).toBeUndefined()
    expect(file.trend.timestamps[0]).toMatchObject({ original: '2025/8/14 22:29', precisionMs: 60_000 })
    expect(file.eventSection?.events[0].name).toBe('偏航刹车压力全杀欠压报警')
  })

  it('直接从趋势表头开始的文件以文件名作为故障时间线索', () => {
    const file = parseScadaBeforeFault(readFileSync(realDirect), realDirect)
    expect(file.metadata.faultTime).toBeUndefined()
    expect(file.metadata.turbine).toBeUndefined()
    expect(file.turbine).toBe('BZ20')
    expect(file.faultMarker).toMatchObject({ source: 'file-name-clue', exactSample: false })
    expect(file.qualities).toContainEqual(expect.objectContaining({ code: 'metadata-missing' }))
  })
})
