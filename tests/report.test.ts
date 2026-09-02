import { describe, expect, it } from 'vitest'
import { diagnosticCaseKey, diagnosticSnapshotContext, snapshotFromDiagnosticData } from '../src/diagnostics/caseContext'
import { assessCaseReadiness } from '../src/diagnostics/completeness'
import { buildDiagnosticReport, openPrintableReport, reportToJson, reportToMarkdown, reportToPrintableHtml } from '../src/diagnostics/report'
import type { DiagnosticSource } from '../src/diagnostics/types'
import type { TimelineEvidence, UnifiedTimeline } from '../src/diagnostics/timeline'
import type { BachmannNumericFile } from '../src/diagnostics/bachmann'
import type { ObserverFaultRecord } from '../src/diagnostics/observer'
import { parseFastFoolsHistoryCsv, parseFastFoolsQliFile } from '../src/diagnostics/history'
import { parseKnowledgePackage } from '../src/lib/knowledge'

function source(id: string, name: string, kind: DiagnosticSource['kind']): DiagnosticSource {
  return { id, name, relativePath: name, kind, size: 100, qualities: [] }
}

function time(original = '2026-08-02 22:14:31') {
  const wall = Date.parse(original.replace(' ', 'T') + '+08:00')
  return {
    original,
    normalized: original,
    originalWallClockMs: wall,
    normalizedWallClockMs: wall,
    clockOffsetMs: 0,
    precisionMs: 1_000,
  }
}

function event(
  id: string,
  sourceId: string,
  fileName: string,
  sourceKind: TimelineEvidence['sourceKind'],
  category: TimelineEvidence['category'],
  label: string,
  original = '2026-08-02 22:14:31',
  precisionMs = 1_000,
): TimelineEvidence {
  return {
    id,
    factKind: category === 'measurement' ? 'measurement' : 'event',
    source: { sourceId, fileName, locator: '第 4 行' },
    time: { ...time(original), precisionMs },
    label,
    category,
    sourceKind,
    sourceSequence: 0,
    automaticOrderEligible: true,
    coincidentCount: 1,
  }
}

function timeline(): UnifiedTimeline {
  const items = [
    event('observer:trigger', 'observer', 'BZ21.flt', 'observer-fault', 'fault-marker', 'Observer 触发 0x0081'),
    event('state:1', 'state', 'State_1.bin', 'bachmann-state', 'state', 'Pcs/Run'),
    event('pitch:1', 'pitch', 'Pitch_1.bin', 'bachmann-pitch', 'measurement', 'Pitch1Angle'),
  ]
  const sources = [
    { id: 'observer', name: 'BZ21.flt', relativePath: 'BZ21.flt', kind: 'observer-fault' as const, itemCount: 1, expandedItemCount: 1, clockOffsetMs: 0, automaticOrderEligible: true, qualities: [] },
    { id: 'state', name: 'State_1.bin', relativePath: 'State_1.bin', kind: 'bachmann-state' as const, itemCount: 1, expandedItemCount: 1, clockOffsetMs: 0, automaticOrderEligible: true, qualities: [] },
    { id: 'pitch', name: 'Pitch_1.bin', relativePath: 'Pitch_1.bin', kind: 'bachmann-pitch' as const, itemCount: 1, expandedItemCount: 1, clockOffsetMs: 0, automaticOrderEligible: true, qualities: [] },
    { id: 'history', name: 'history.csv', relativePath: 'history.csv', kind: 'history-export' as const, itemCount: 10, expandedItemCount: 10, clockOffsetMs: 0, automaticOrderEligible: true, qualities: [] },
  ]
  return {
    items,
    expandedEvidenceCount: items.length,
    totalEvidenceCount: 13,
    sources,
    warnings: [],
    compactedMeasurements: [],
    excluded: { pitchRowsWithoutAbsoluteTime: 0 },
  }
}

describe('diagnostic report and AI case context', () => {
  it('includes Observer trigger and cross-source coverage without claiming root cause', () => {
    const sources = [
      source('observer', 'BZ21.flt', 'observer-fault'),
      source('state', 'State_1.bin', 'bachmann-state'),
      source('pitch', 'Pitch_1.bin', 'bachmann-pitch'),
      source('history', 'history.csv', 'history-export'),
    ]
    const readiness = assessCaseReadiness(sources)
    const report = buildDiagnosticReport(readiness, timeline(), sources)
    const titles = report.findings.map((finding) => finding.title)
    expect(titles).toEqual(expect.arrayContaining(['变频器录波覆盖', '主控状态上下文', '变桨证据覆盖', '长时间趋势覆盖']))
    expect(report.findings.find((finding) => finding.id === 'observer-record')?.evidence[0].source).toBe('BZ21.flt')
    expect(report.findings.find((finding) => finding.id === 'observer-record')?.conclusion).toContain('不能单独确认故障根因')
    expect(report.totalEvidenceCount).toBe(13)
  })

  it('exports all acquisition fields and labels the AI case facts', () => {
    const sources = [source('scada', 'beforefault.csv', 'scada-before-fault')]
    const readiness = assessCaseReadiness(sources)
    const report = buildDiagnosticReport(readiness, timeline(), sources)
    const markdown = reportToMarkdown(report)
    const json = reportToJson(report)
    expect(markdown).toContain('已有资料：')
    expect(markdown).toContain('推荐点位/范围：')
    expect(json).toContain('need-alarm')

    const snapshot = snapshotFromDiagnosticData(readiness, report, sources, timeline())
    const context = diagnosticSnapshotContext(snapshot)
    expect(context).toContain('当前故障案例证据')
    expect(context).toContain('BZ21.flt')
    expect(context).toContain('原始定位')
    expect(context).toContain('不要把“候选”“可能”“限制”改写成已确认根因')
    expect(context).not.toContain('Float64Array')
  })

  it('carries FastFools point availability evidence into report exports and AI context without overstating export rights', () => {
    const encode = (value: string) => new TextEncoder().encode(value)
    const history = parseFastFoolsHistoryCsv(encode([
      '采样时间,INS001.UNIT.CI_PitchMotorCurrentS1(变桨轴1电机电流)',
      '2026-07-11 09:49:36,12',
      '2026-07-11 09:49:37,13',
    ].join('\n')), 'pitch.csv', 'BZ01/pitch.csv')
    const definition = parseFastFoolsQliFile(encode([
      '@FIELDS', 'NAME,DESCRIPTION', '@ITEM_DF',
      '"INS001.UNIT.CI_PitchMotorCurrentS1","变桨轴1电机电流"',
      '"INS001.UNIT.CI_DefinitionOnly","仅定义点"',
    ].join('\n')), 'ITEM_DF_all.qli', 'cache/ITEM_DF_all.qli')
    const historized = parseFastFoolsQliFile(encode([
      '@FIELDS', 'NAME,ITEM_NAME', '@ITEM_HIS_DF',
      '"THE_1_SEC:INS001.UNIT.CI_HistorizedOnly","INS001.UNIT.CI_HistorizedOnly"',
    ].join('\n')), 'ITEM_HIS_DF.qli', 'cache/ITEM_HIS_DF.qli')
    const cached = parseFastFoolsQliFile(encode([
      '@FIELDS', 'ITEM_VALUE,SAMPLE_TIME,NAME', '@ITEM_HISTORY',
      '8,"11-07-2026 09:49:36","THE_1_SEC:INS001.UNIT.CI_WindSpeed1/11-JUL-26 09:49:36.000/Value"',
    ].join('\n')), 'ITEM_HISTORY.qli', 'cache/ITEM_HISTORY.qli')
    const sources = [
      source('history', 'BZ01/pitch.csv', 'history-export'),
      source('cache', 'cache/ITEM_HISTORY.qli', 'history-cache'),
    ]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources, {
      history: [history], qli: [definition, historized, cached],
    })
    const finding = report.findings.find((item) => item.id === 'fastfools-point-availability')
    expect(finding?.conclusion).toContain('1 个本机实际 CSV 导出点')
    expect(finding?.conclusion).toContain('1 个 QLI 缓存有值点')
    expect(finding?.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'BZ01/pitch.csv', locator: '第 1 列' }),
      expect.objectContaining({ source: 'cache/ITEM_HISTORY.qli', locator: 'THE_1_SEC' }),
      expect.objectContaining({ source: 'cache/ITEM_HIS_DF.qli', locator: '第 4 行' }),
      expect.objectContaining({ source: 'cache/ITEM_DF_all.qli', locator: '第 5 行' }),
    ]))
    expect(finding?.caveats.join(' ')).toContain('不代表当前 FastFools 服务、风机或账号仍可导出')
    expect(reportToMarkdown(report)).toContain('FastFools 点位能力目录')
    expect(reportToJson(report)).toContain('definition-only')

    const context = diagnosticSnapshotContext(snapshotFromDiagnosticData(assessCaseReadiness(sources), report, sources, timeline()))
    expect(context).toContain('FastFools 点位能力目录')
    expect(context).toContain('cache/ITEM_HISTORY.qli')
  })

  it('makes a standalone printable report without allowing diagnostic text to become HTML', () => {
    const sources = [source('scada', 'beforefault.csv', 'scada-before-fault')]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources)
    const printable = reportToPrintableHtml({ ...report, headline: '<script>unsafe</script>' })
    expect(printable).toContain('<!doctype html>')
    expect(printable).toContain('建议补取的数据')
    expect(printable).toContain('&lt;script&gt;unsafe&lt;/script&gt;')
    expect(printable).not.toContain('<script>unsafe</script>')
  })

  it('writes the printable report before asking the new local window to print', () => {
    const sources = [source('scada', 'beforefault.csv', 'scada-before-fault')]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources)
    const calls: string[] = []
    let onLoad: (() => void) | undefined
    const result = openPrintableReport(report, () => ({
      opener: {},
      document: {
        write: (contents) => { calls.push(`write:${contents.startsWith('<!doctype html>')}`) },
        close: () => { calls.push('close') },
      },
      addEventListener: (_type, listener) => { onLoad = listener; calls.push('listen') },
      focus: () => { calls.push('focus') },
      print: () => { calls.push('print') },
    }))

    expect(result).toBe('opened')
    expect(calls).toEqual(['listen', 'write:true', 'close'])
    onLoad?.()
    expect(calls).toEqual(['listen', 'write:true', 'close', 'focus', 'print'])
  })

  it('adds only case-anchored maintenance references with exact citations and carries them into AI case context', () => {
    const sources = [source('observer', 'BZ21.flt', 'observer-fault')]
    const index = parseKnowledgePackage(JSON.stringify({
      schemaVersion: 1,
      chunkCount: 2,
      chunksFile: 'chunks.ndjson',
    }), [
      JSON.stringify({
        id: 'matching', relativePath: '变频器/故障码说明.pdf', name: '故障码说明.pdf', category: '变频器',
        extension: '.pdf', sha256: 'a'.repeat(64), locator: '第 12 页', text: 'Observer 故障代码 0x0081：检查记录和接线。',
      }),
      JSON.stringify({
        id: 'unrelated', relativePath: '变桨/其他故障.pdf', name: '其他故障.pdf', category: '变桨',
        extension: '.pdf', sha256: 'b'.repeat(64), locator: '第 2 页', text: 'Observer 故障代码 0x0082：仅供其他案例参考。',
      }),
    ].join('\n'))
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources, { knowledge: index })
    const finding = report.findings.find((item) => item.id === 'maintenance-source-reference')
    expect(finding).toMatchObject({ confidence: 'low' })
    expect(finding?.evidence).toHaveLength(1)
    expect(finding?.evidence[0]).toMatchObject({
      source: '变频器/故障码说明.pdf', locator: '第 12 页', factKind: 'maintenance-source',
    })
    expect(finding?.evidence[0].fact).toContain('0x0081')
    expect(finding?.evidence[0].fact).not.toContain('0x0082')

    const snapshot = snapshotFromDiagnosticData(assessCaseReadiness(sources), report, sources, timeline())
    const context = diagnosticSnapshotContext(snapshot)
    expect(context).toContain('检修资料事实（仅供核对）')
    expect(context).toContain('变频器/故障码说明.pdf')
    expect(context).toContain('第 12 页')
    expect(context).toContain('检查记录和接线')
  })

  it('states the local knowledge boundary when the package is absent or has no anchored hit', () => {
    const sources = [source('observer', 'BZ21.flt', 'observer-fault')]
    const readiness = assessCaseReadiness(sources)
    const withoutPackage = buildDiagnosticReport(readiness, timeline(), sources)
    const missing = withoutPackage.findings.find((item) => item.id === 'maintenance-source-reference')
    expect(missing?.conclusion).toContain('未加载本地检修资料知识包')
    expect(missing?.evidence).toEqual([])

    const unrelatedOnly = parseKnowledgePackage(JSON.stringify({ schemaVersion: 1, chunkCount: 1, chunksFile: 'chunks.ndjson' }), JSON.stringify({
      id: 'other', relativePath: '主控/无关说明.pdf', name: '无关说明.pdf', category: '主控',
      extension: '.pdf', sha256: 'c'.repeat(64), locator: '第 1 页', text: 'Observer 故障代码 0x0099。',
    }))
    const uncovered = buildDiagnosticReport(readiness, timeline(), sources, { knowledge: unrelatedOnly })
    const noHit = uncovered.findings.find((item) => item.id === 'maintenance-source-reference')
    expect(noHit?.conclusion).toContain('资料未覆盖')
    expect(noHit?.evidence).toEqual([])
    expect(reportToMarkdown(uncovered)).toContain('未生成任何假引用')
  })

  it('does not truncate the maintenance reference out of a long AI case summary', () => {
    const sources = [source('observer', 'BZ21.flt', 'observer-fault')]
    const index = parseKnowledgePackage(JSON.stringify({ schemaVersion: 1, chunkCount: 1, chunksFile: 'chunks.ndjson' }), JSON.stringify({
      id: 'matching', relativePath: '变频器/故障码说明.pdf', name: '故障码说明.pdf', category: '变频器',
      extension: '.pdf', sha256: 'f'.repeat(64), locator: '第 7 页', text: 'Observer 故障代码 0x0081 的检查资料。',
    }))
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources, { knowledge: index })
    const maintenance = report.findings.find((item) => item.id === 'maintenance-source-reference')!
    const filler = Array.from({ length: 8 }, (_, index) => ({
      id: `filler-${index}`, title: `其他 finding ${index}`, conclusion: '无关摘要', confidence: 'low' as const,
      evidence: [], caveats: [], actions: [],
    }))
    const delayed = { ...report, findings: [...filler, maintenance] }
    const context = diagnosticSnapshotContext(snapshotFromDiagnosticData(assessCaseReadiness(sources), delayed, sources, timeline()))
    expect(context).toContain('检修资料事实（仅供核对）')
    expect(context).toContain('变频器/故障码说明.pdf')
  })

  it('keeps OCR and partial-package caveats attached to maintenance references', () => {
    const manifest = JSON.stringify({
      schemaVersion: 2,
      chunkCount: 1,
      chunksFile: 'chunks.ndjson',
      files: [{
        relativePath: '电气/保护定值单.jpg', name: '保护定值单.jpg', category: '电气', extension: '.jpg',
        sha256: 'd'.repeat(64), extraction: 'partial-ocr', chunkCount: 1,
        ocr: { engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'], sourcePages: 2, importedPages: 1, reviewedPages: 0, complete: false, minimumMeanConfidence: 0.8 },
      }],
      ocrImport: { schemaVersion: 1, sourceFile: 'ocr.json', sidecarSha256: 'e'.repeat(64), engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'], documentCount: 1, pageCount: 1 },
    })
    const index = parseKnowledgePackage(manifest, JSON.stringify({
      id: 'ocr', relativePath: '电气/保护定值单.jpg', name: '保护定值单.jpg', category: '电气', extension: '.jpg',
      sha256: 'd'.repeat(64), locator: '第 1 页', text: 'Observer 故障代码 0x0081 的保护定值待核对。', contentSource: 'ocr',
      ocr: { engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'], page: 1, meanConfidence: 0.82, reviewed: false },
    }))
    const report = buildDiagnosticReport(assessCaseReadiness([source('observer', 'BZ21.flt', 'observer-fault')]), timeline(), [source('observer', 'BZ21.flt', 'observer-fault')], { knowledge: index })
    const finding = report.findings.find((item) => item.id === 'maintenance-source-reference')
    expect(finding?.evidence[0].fact).toContain('OCR 未校对')
    expect(finding?.caveats.join(' ')).toContain('部分提取')
    expect(finding?.caveats.join(' ')).toContain('未人工校对')
    expect(finding?.caveats.join(' ')).toContain('不能直接作为资料事实')
  })

  it('reports blocked and unwritable print windows without throwing', () => {
    const sources = [source('scada', 'beforefault.csv', 'scada-before-fault')]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), timeline(), sources)
    expect(openPrintableReport(report, () => null)).toBe('blocked')
    expect(openPrintableReport(report, () => { throw new Error('popup blocked') })).toBe('blocked')
    expect(openPrintableReport(report, () => ({
      opener: {},
      document: {
        write: () => { throw new Error('document unavailable') },
        close: () => undefined,
      },
      addEventListener: () => undefined,
      focus: () => undefined,
      print: () => undefined,
    }))).toBe('failed')
  })

  it('changes the AI session key when evidence changes and keeps it stable for rerenders', () => {
    const sources = [source('scada', 'beforefault.csv', 'scada-before-fault')]
    const readiness = assessCaseReadiness(sources)
    const report = buildDiagnosticReport(readiness, timeline(), sources)
    const snapshot = snapshotFromDiagnosticData(readiness, report, sources, timeline())
    const first = diagnosticCaseKey(snapshot)
    const same = diagnosticCaseKey({ ...snapshot, report: { ...snapshot.report, generatedAt: 'later' } })
    const changed = diagnosticCaseKey({
      ...snapshot,
      timeline: { ...snapshot.timeline, totalEvidenceCount: snapshot.timeline.totalEvidenceCount + 1 },
    })
    expect(same).toBe(first)
    expect(changed).not.toBe(first)
    expect(diagnosticCaseKey(null)).toBe('no-diagnostic-case')
  })

  it('reports nearby cross-source records as temporal evidence rather than causality', () => {
    const alarm = event('alarm:1', 'alarm', 'Alarm_1.bin', 'bachmann-alarm', 'alarm', 'A_PcsError', '2026-08-02 22:14:31.000', 1)
    alarm.engineeringValue = true
    const observer = event('observer:1', 'observer', 'BZ21.flt', 'observer-fault', 'fault-marker', 'Observer 触发 0x0081', '2026-08-02 22:14:32', 1_000)
    const state = event('state:1', 'state', 'State_1.bin', 'bachmann-state', 'state', 'Pcs → Fault', '2026-08-02 22:14:31.250', 1)
    const aligned: UnifiedTimeline = {
      items: [alarm, state, observer],
      expandedEvidenceCount: 3,
      totalEvidenceCount: 3,
      sources: [],
      warnings: [],
      compactedMeasurements: [],
      excluded: { pitchRowsWithoutAbsoluteTime: 0 },
    }
    const sources = [
      source('alarm', 'Alarm_1.bin', 'bachmann-alarm'),
      source('state', 'State_1.bin', 'bachmann-state'),
      source('observer', 'BZ21.flt', 'observer-fault'),
    ]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), aligned, sources)
    const finding = report.findings.find((item) => item.id === 'cross-source-temporal-relation')
    expect(finding?.conclusion).toContain('不证明触发方向或根因')
    expect(finding?.evidence.map((item) => item.fact)).toEqual(expect.arrayContaining([
      expect.stringContaining('晚 250.000 毫秒'),
      expect.stringContaining('晚 1.000 秒'),
    ]))
    expect(finding?.evidence.every((item) => item.factKind === 'event')).toBe(true)
  })

  it('uses a case-integrity warning as the headline instead of one source event', () => {
    const scada = event('scada:1', 'scada', 'beforefault015.csv', 'scada-before-fault', 'alarm', '变频器故障', '2026-08-02 22:14:32')
    scada.turbine = 'BZ15'
    const observer = event('observer:1', 'observer', 'BZ21.flt', 'observer-fault', 'fault-marker', 'Observer 触发 0x0081', '2025-09-20 21:45:27')
    observer.turbine = 'BZ21'
    const mixed: UnifiedTimeline = {
      items: [observer, scada],
      expandedEvidenceCount: 2,
      totalEvidenceCount: 2,
      sources: [],
      warnings: [{
        code: 'case-turbine-conflict', severity: 'error', sourceIds: ['scada', 'observer'],
        message: '故障标记涉及多个风机（BZ15、BZ21），不能作为同一次故障合并诊断。',
      }],
      compactedMeasurements: [],
      excluded: { pitchRowsWithoutAbsoluteTime: 0 },
    }
    const sources = [
      source('scada', 'beforefault015.csv', 'scada-before-fault'),
      source('observer', 'BZ21.flt', 'observer-fault'),
    ]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), mixed, sources)
    expect(report.headline).toContain('不能作为同一次故障')
    expect(report.confidence).toBe('very-low')
    expect(report.findings[0]).toMatchObject({ id: 'case-integrity-conflict', confidence: 'low' })
    expect(report.findings).toHaveLength(1)
    expect(report.boundaries.join(' ')).toContain('停止跨来源组合分析')
  })

  it('caps a large conflict report with representative source evidence and preserves the AI safety tail', () => {
    const manySources = Array.from({ length: 150 }, (_, index) => source(`observer-${index}`, `BZ19 ${index}.flt`, 'observer-fault'))
    const conflictTimeline: UnifiedTimeline = {
      items: [],
      expandedEvidenceCount: 0,
      totalEvidenceCount: 1_440_000,
      sources: manySources.map((item, index) => ({
        id: item.id,
        name: item.name,
        relativePath: item.relativePath,
        kind: item.kind,
        itemCount: 9_600,
        expandedItemCount: index < 2 ? 9_600 : 0,
        clockOffsetMs: 0,
        automaticOrderEligible: true,
        qualities: [],
      })),
      warnings: [{
        code: 'fault-marker-conflict', severity: 'warning', sourceIds: manySources.map((item) => item.id),
        message: '不同来源的故障/触发标记相差超过 1 分钟。',
      }],
      compactedMeasurements: [],
      excluded: { pitchRowsWithoutAbsoluteTime: 0 },
    }
    const readiness = assessCaseReadiness(manySources)
    const report = buildDiagnosticReport(readiness, conflictTimeline, manySources)
    const finding = report.findings[0]

    expect(finding).toMatchObject({ id: 'case-integrity-conflict', evidenceTotalCount: 150 })
    expect(finding.evidence).toHaveLength(16)
    expect(finding.evidence.map((item) => item.source)).toEqual(expect.arrayContaining(['BZ19 0.flt', 'BZ19 149.flt']))
    expect(reportToMarkdown(report)).toContain('代表证据已列出 16 / 150 条')
    const context = diagnosticSnapshotContext(snapshotFromDiagnosticData(readiness, report, manySources, conflictTimeline))
    expect(context.length).toBeLessThanOrEqual(18_000)
    expect(context).toContain('代表证据仅展开 6 / 150 条')
    expect(context.endsWith('不能凭空补全。')).toBe(true)
  })

  it('writes parsed Observer, Pitch and history summaries without asserting a root cause', () => {
    const observer: ObserverFaultRecord = {
      fileName: 'BZ21.flt',
      observerProfileId: 'longyuan-gen3-v231',
      observerProfileName: '龙源三代 2.0MW',
      observerVersion: 'Observer V2.3.1 b（三期）',
      header: {
        formatMarker: 100, deviceId: 'inu_v2.0', side: 'machine', faultCode: 0x81, faultCodeHex: '0x0081',
        timestamp: '2026-08-02T22:14:31', timestampDate: new Date(), sampleLength: 3, sampleDivisor: 1,
        samplePeriodMs: 0.5, postTriggerSamples: 1, triggerSampleIndex: 2, channelCount: 1,
        channelAddresses: [1], dataOffset: 50, expectedDataBytes: 12, trailingBytes: 0,
      },
      channels: [{
        index: 0, address: 1, addressHex: '0x0001',
        raw: Float64Array.from([10, 11, 12]), engineering: Float64Array.from([10, 11, 12]), qualities: [],
        definition: { section: 'var', name: 'mpr_udc', address: 1, hint: '直流母线', unit: 'V', qbit: 0, type: 'signed' },
      }],
      qualities: [],
    }
    const pitch: BachmannNumericFile = {
      kind: 'pitch', sourceFile: 'Pitch.bin', channelsVersion: 1, controllerCycleSeconds: 0.01,
      channels: ['CI_PitchPositionA1', 'CI_PitchPositionA2', 'CI_PitchPositionA3'].map((name, index) => ({
        index, name, sourceName: name, unit: '', displayUnit: 'deg', dataType: 'double',
      })),
      records: [
        { sourceFile: 'Pitch.bin', byteOffset: 4, rowIndex: 0, values: Float64Array.from([1, 1, 1]), originalTime: 0, relativeTime: 0 },
        { sourceFile: 'Pitch.bin', byteOffset: 28, rowIndex: 1, values: Float64Array.from([1, 2, 1]), originalTime: 0, relativeTime: 0 },
      ],
      rowBytes: 32, trailingBytes: 0,
      qualities: [{ code: 'invalid-timestamp', severity: 'warning', message: 'Pitch 行时间未验证。' }],
    }
    const history = [{
      fileName: 'history.csv', relativePath: 'history.csv', byteLength: 50, encoding: 'UTF-8' as const,
      headerStyle: 'single-row' as const, headerRows: [1], timestamps: [
        { original: '2026-08-01 00:00:00', canonical: '2026-08-01T00:00:00', precisionMs: 1_000 as const, localTimeMs: 0 },
        { original: '2026-08-01 00:01:00', canonical: '2026-08-01T00:01:00', precisionMs: 1_000 as const, localTimeMs: 60_000 },
      ], sourceRows: Uint32Array.from([2, 3]),
      signals: [{ index: 1, rawHeader: 'UNIT.Temp', pointName: 'UNIT.Temp', values: Float64Array.from([10, 20]), missingCount: 0, invalidCount: 0, minimum: 10, maximum: 20 }],
      startTime: { original: '2026-08-01 00:00:00', canonical: '2026-08-01T00:00:00', precisionMs: 1_000 as const, localTimeMs: 0 },
      endTime: { original: '2026-08-01 00:01:00', canonical: '2026-08-01T00:01:00', precisionMs: 1_000 as const, localTimeMs: 60_000 },
      samplePeriodMs: 60_000, samplePeriodVerified: true, duplicateTimestampCount: 0, reversedTimestampCount: 0,
      gapCount: 0, invalidCells: [], qualities: [],
    }]
    const adjusted: UnifiedTimeline = {
      ...timeline(),
      warnings: [{ code: 'clock-adjusted', severity: 'info', sourceIds: ['observer'], message: 'Observer 已应用人工时钟偏移。' }],
      sources: [{ id: 'observer', name: 'BZ21.flt', relativePath: 'BZ21.flt', kind: 'observer-fault', itemCount: 1, expandedItemCount: 1, clockOffsetMs: 3_000, automaticOrderEligible: true, qualities: [] }],
    }
    const sources = [
      source('observer', 'BZ21.flt', 'observer-fault'),
      source('pitch', 'Pitch.bin', 'bachmann-pitch'),
      source('history', 'history.csv', 'history-export'),
    ]
    const report = buildDiagnosticReport(assessCaseReadiness(sources), adjusted, sources, { observer: [observer], pitch: [pitch], history })
    expect(report.findings.map((item) => item.id)).toEqual(expect.arrayContaining([
      'observer-signal-summary', 'observer-fault-code-reference', 'pitch-three-blade-comparison', 'long-trend-summary', 'clock-quality-and-conflicts',
    ]))
    const markdown = reportToMarkdown(report)
    expect(markdown).toContain('直流母线：最小 10，最大 12')
    expect(markdown).toContain('0x0081（十进制 129）：网侧故障')
    expect(markdown).toContain('龙源-国电龙源电气2.0MW变流器故障排查手册V1.0.pdf')
    expect(markdown).toContain('三、故障类型（机侧故障表）')
    expect(markdown).toContain('最大离散度 1')
    expect(markdown).toContain('不能单凭差异判定跟随故障')
    expect(markdown).toContain('不包含厂家阈值')
  })
})
