import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { timelineWarningKey } from '../src/diagnostics/timelineWarning'
import type { BachmannAlarmFile, BachmannAlarmSymbols } from '../src/diagnostics/bachmann'
import {
  parseBachmannAlarmFile,
  parseBachmannAlarmSymbols,
  parseBachmannNumericFile,
  parseBachmannNumericSymbols,
  parseBachmannStateFile,
  parseBachmannStateSymbols,
} from '../src/diagnostics/bachmann'
import {
  decodeObserverDefinition,
  parseObserverDeviceDefinition,
  parseObserverFault,
} from '../src/diagnostics/observer'
import { parseScadaBeforeFault } from '../src/diagnostics/scada'
import { parseFastFoolsHistoryCsv, parseFastFoolsQliFile } from '../src/diagnostics/history'
import {
  buildUnifiedTimeline,
  wallClockMilliseconds,
} from '../src/diagnostics/timeline'
import type { DiagnosticSource } from '../src/diagnostics/types'

function source(id: string, name: string, kind: DiagnosticSource['kind']): DiagnosticSource {
  return { id, name, relativePath: name, kind, size: 1, qualities: [] }
}

it('为同类但不同来源的时间线警告生成稳定唯一键', () => {
  const first = timelineWarningKey({
    code: 'case-boundary-conflict',
    severity: 'error',
    message: '目录 A 跨越多个故障时段。',
    sourceIds: ['source-b', 'source-a'],
  })
  const same = timelineWarningKey({
    code: 'case-boundary-conflict',
    severity: 'error',
    message: '目录 A 跨越多个故障时段。',
    sourceIds: ['source-a', 'source-b'],
  })
  const second = timelineWarningKey({
    code: 'case-boundary-conflict',
    severity: 'error',
    message: '目录 B 跨越多个故障时段。',
    sourceIds: ['source-c'],
  })

  expect(first).toBe(same)
  expect(first).not.toBe(second)
})

function scadaCsv(minute = false): Uint8Array {
  const first = minute ? '2026-08-02 22:14' : '2026-08-02 22:14:31'
  const second = minute ? '2026-08-02 22:15' : '2026-08-02 22:14:32'
  return new TextEncoder().encode([
    '报表名称,故障五分钟数据',
    '故障风机,BZ15',
    `故障时刻,${second}`,
    '',
    '采样时间,风机状态,电流(A)',
    `${first},3,10`,
    `${second},4,11`,
    '报警时间,风机号,名称,刹车等级,item名称',
    `${second},BZ15,变频器故障,RF,A_PcsError`,
  ].join('\r\n'))
}

function observerFault(): Uint8Array {
  const device = new TextEncoder().encode('inu_v2.0')
  const sampleLength = 3
  const size = 4 + device.length + 1 + 2 + 4 + 24 + 20 + 2 + sampleLength * 4
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 100, true)
  bytes.set(device, 4)
  let cursor = 4 + device.length + 1
  view.setUint16(cursor, 1, true); cursor += 2
  view.setUint32(cursor, 0x81, true); cursor += 4
  for (const value of [2026, 8, 2, 22, 14, 32]) {
    view.setUint32(cursor, value, true); cursor += 4
  }
  view.setUint32(cursor, sampleLength, true); cursor += 4
  view.setUint32(cursor, 2, true); cursor += 4
  view.setUint32(cursor, 1, true); cursor += 4
  view.setUint32(cursor, 1, true); cursor += 4
  view.setUint32(cursor, 0, true); cursor += 4
  view.setUint16(cursor, 0x1234, true); cursor += 2
  for (const value of [10, 20, 30]) {
    view.setUint32(cursor, value, true); cursor += 4
  }
  return bytes
}

function alarmFile(options: { reversed?: boolean } = {}): BachmannAlarmFile {
  const symbols: BachmannAlarmSymbols = {
    channelsVersion: 7,
    controllerCycleSeconds: 0.01,
    alarms: [{
      index: 1, name: 'A_Test', displayName: 'Test alarm', description: '',
      level: 'RF', reset: 'MR', category: 'Fault',
    }],
  }
  const bytes = new Uint8Array(4 + 16 * 2)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 7, true)
  const seconds = options.reversed ? [1_788_800_073, 1_788_800_072] : [1_788_800_071, 1_788_800_072]
  for (let index = 0; index < 2; index += 1) {
    const offset = 4 + index * 16
    view.setInt32(offset, 1, true)
    view.setBigUint64(offset + 4, BigInt(seconds[index]), true)
    view.setInt32(offset + 12, 0, true)
  }
  return parseBachmannAlarmFile(bytes, options.reversed ? 'Alarm_reversed.bin' : 'Alarm_ok.bin', symbols)
}

describe('unified diagnostic timeline', () => {
  it('orders sources by adjusted wall-clock time without overwriting original time', () => {
    const scada = parseScadaBeforeFault(scadaCsv(), 'beforefault015_2026-08-02-22-14-32.csv')
    const observer = parseObserverFault(observerFault(), 'BZ15 2 2026-08-02 22#14#32 0x0081.flt')
    const sources = [
      source('scada', scada.fileName, 'scada-before-fault'),
      source('observer', observer.fileName, 'observer-fault'),
    ]
    const timeline = buildUnifiedTimeline({
      sources,
      scada: [scada],
      observer: [observer],
      offsets: { sources: { observer: -2_000 } },
    })
    const trigger = timeline.items.find((item) => item.id === 'observer:trigger')!
    expect(trigger.time).toMatchObject({
      original: '2026-08-02T22:14:32',
      normalized: '2026-08-02T22:14:30',
      clockOffsetMs: -2_000,
    })
    expect(trigger.time!.normalizedWallClockMs).toBe(trigger.time!.originalWallClockMs - 2_000)
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'clock-adjusted' }))
    const eligible = timeline.items.filter((item) => item.automaticOrderEligible)
    expect(eligible.map((item) => item.time!.normalizedWallClockMs)).toEqual(
      [...eligible].map((item) => item.time!.normalizedWallClockMs).sort((left, right) => left - right),
    )
  })

  it('rejects fault markers from different turbines as one diagnostic case', () => {
    const scada = parseScadaBeforeFault(scadaCsv(), 'beforefault015_2026-08-02-22-14-32.csv')
    const observer = parseObserverFault(observerFault(), 'BZ21 2 2026-08-02 22#14#32 0x0081.flt')
    const timeline = buildUnifiedTimeline({
      sources: [
        source('scada', scada.fileName, 'scada-before-fault'),
        source('observer', observer.fileName, 'observer-fault'),
      ],
      scada: [scada],
      observer: [observer],
    })
    expect(timeline.warnings).toContainEqual(expect.objectContaining({
      code: 'case-turbine-conflict',
      severity: 'error',
      sourceIds: expect.arrayContaining(['scada', 'observer']),
      message: expect.stringMatching(/BZ15.*BZ21|BZ21.*BZ15/),
    }))
  })

  it('preserves sub-millisecond Observer sample precision instead of rounding timestamps to seconds', () => {
    const observer = parseObserverFault(observerFault(), 'BZ15 2 2026-08-02 22#14#32 0x0081.flt')
    observer.header.samplePeriodMs = 0.5
    const timeline = buildUnifiedTimeline({
      sources: [source('observer', observer.fileName, 'observer-fault')],
      observer: [observer],
    })
    const measurements = timeline.items.filter((item) => item.category === 'measurement')
    expect(measurements.map((item) => item.time?.precisionMs)).toEqual([1_000, 1_000, 1_000])
    expect(measurements.map((item) => item.time?.displayResolutionMs)).toEqual([0.5, 0.5, 0.5])
    expect(measurements.map((item) => item.time?.original)).toEqual([
      '2026-08-02T22:14:31.999000',
      '2026-08-02T22:14:31.999500',
      '2026-08-02T22:14:32.000000',
    ])
    expect(measurements.map((item) => item.time?.originalWallClockMs)).toEqual([
      wallClockMilliseconds('2026-08-02T22:14:32')! - 1,
      wallClockMilliseconds('2026-08-02T22:14:32')! - 0.5,
      wallClockMilliseconds('2026-08-02T22:14:32'),
    ])
  })

  it('cites the actual imported Observer definition path instead of fabricating a generic file name', () => {
    const definition = parseObserverDeviceDefinition(
      '[var]\nname=value\naddress=0x1234\nhint=value\nunit=V\nqbit=0\ntype=signed',
      'case/devices/inu_v2.0.dev',
    )
    const observer = parseObserverFault(observerFault(), 'case/fault.flt', definition)
    const timeline = buildUnifiedTimeline({ observer: [observer] })
    const measurement = timeline.items.find((item) => item.category === 'measurement')
    expect(measurement?.definition).toMatchObject({
      fileName: 'case/devices/inu_v2.0.dev',
      locator: '地址 0x1234',
    })
  })

  it('keeps equal-time records deterministic and marks them as coincident instead of inventing causality', () => {
    const scada = parseScadaBeforeFault(scadaCsv(), 'beforefault015_2026-08-02-22-14-32.csv')
    const timeline = buildUnifiedTimeline({
      sources: [source('scada', scada.fileName, 'scada-before-fault')],
      scada: [scada],
    })
    const sameTime = timeline.items.filter((item) =>
      item.time?.originalWallClockMs === wallClockMilliseconds('2026-08-02T22:14:32'),
    )
    expect(sameTime.length).toBeGreaterThan(2)
    expect(sameTime.every((item) => item.coincidentCount === sameTime.length)).toBe(true)
    expect(sameTime.map((item) => item.sourceSequence)).toEqual(
      [...sameTime].map((item) => item.sourceSequence).sort((left, right) => left - right),
    )
  })

  it('preserves minute precision and CSV row/column/sample traceability', () => {
    const scada = parseScadaBeforeFault(scadaCsv(true), 'beforefault015_2026-08-02-22-15-00.csv')
    const timeline = buildUnifiedTimeline({
      sources: [source('scada', scada.fileName, 'scada-before-fault')],
      scada: [scada],
    })
    const measurement = timeline.items.find((item) => item.category === 'measurement')!
    expect(measurement.time?.precisionMs).toBe(60_000)
    expect(measurement.source).toMatchObject({ sourceId: 'scada', sourceRow: 6, sampleIndex: 0, columnIndex: 1 })
    expect(measurement.source.locator).toBe('CSV 第 6 行，第 2 列')
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'minute-precision' }))
  })

  it('compacts large SCADA measurements without dropping events, counts, or raw trend arrays', () => {
    const scada = parseScadaBeforeFault(scadaCsv(), 'beforefault015_2026-08-02-22-14-32.csv')
    const timeline = buildUnifiedTimeline({
      sources: [source('scada', scada.fileName, 'scada-before-fault')],
      scada: [scada],
      maxExpandedMeasurementsPerSource: 3,
    })
    expect(scada.trend.columns[0].values).toHaveLength(2)
    expect(timeline.items.map((item) => item.category)).toEqual(['fault-marker', 'alarm'])
    expect(timeline.expandedEvidenceCount).toBe(2)
    expect(timeline.totalEvidenceCount).toBe(6)
    expect(timeline.sources[0]).toMatchObject({ itemCount: 6, expandedItemCount: 2 })
    expect(timeline.compactedMeasurements).toEqual([expect.objectContaining({
      sourceId: 'scada', sampleCount: 2, signalCount: 2, evidenceCount: 4,
    })])
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'measurement-compacted' }))
  })

  it('still expands a measurement source at the configured limit', () => {
    const scada = parseScadaBeforeFault(scadaCsv(), 'beforefault015_2026-08-02-22-14-32.csv')
    const timeline = buildUnifiedTimeline({
      sources: [source('scada', scada.fileName, 'scada-before-fault')],
      scada: [scada],
      maxExpandedMeasurementsPerSource: 4,
    })
    expect(timeline.items).toHaveLength(6)
    expect(timeline.expandedEvidenceCount).toBe(6)
    expect(timeline.totalEvidenceCount).toBe(6)
    expect(timeline.compactedMeasurements).toHaveLength(0)
  })

  it('compacts later small Observer sources when their combined measurements exceed the case budget', () => {
    const records = Array.from({ length: 4 }, (_, index) => {
      const record = parseObserverFault(
        observerFault(),
        `BZ15 2 2026-08-02 22#14#3${index} 0x0081-${index}.flt`,
      )
      record.header.timestamp = `2026-08-02T22:14:3${index}`
      return record
    })
    const sources = records.map((record, index) => source(`observer-${index}`, record.fileName, 'observer-fault'))
    const timeline = buildUnifiedTimeline({
      sources,
      observer: records,
      maxExpandedMeasurementsPerSource: 4,
      maxExpandedMeasurementsTotal: 6,
    })

    expect(records.every((record) => record.channels[0].raw.length === 3)).toBe(true)
    expect(timeline.items.filter((item) => item.category === 'fault-marker')).toHaveLength(4)
    expect(timeline.items.filter((item) => item.category === 'measurement')).toHaveLength(6)
    expect(timeline.expandedEvidenceCount).toBe(10)
    expect(timeline.totalEvidenceCount).toBe(16)
    expect(timeline.compactedMeasurements).toHaveLength(2)
    expect(timeline.compactedMeasurements.map((item) => item.sourceId)).toEqual(['observer-2', 'observer-3'])
    expect(timeline.sources.map((item) => item.itemCount)).toEqual([4, 4, 4, 4])
    expect(timeline.sources.map((item) => item.expandedItemCount)).toEqual([4, 4, 1, 1])
    expect(timeline.warnings).toContainEqual(expect.objectContaining({
      code: 'measurement-compacted',
      message: expect.stringContaining('案例总展开上限'),
    }))
  })

  it('keeps minute-precision warnings when a history source is compacted', () => {
    const history = parseFastFoolsHistoryCsv(new TextEncoder().encode([
      '采样时间,INS028.UNIT.CI_PitchCabinetTempS1(变桨轴1轴箱温度)',
      '2026-04-26 16:30,35.3',
      '2026-04-26 16:31,35.5',
    ].join('\r\n')), 'pitch-temp.csv')
    const timeline = buildUnifiedTimeline({
      sources: [source('history', history.fileName, 'history-export')],
      history: [history],
      maxExpandedMeasurementsPerSource: 1,
    })
    expect(timeline.items).toHaveLength(0)
    expect(timeline.totalEvidenceCount).toBe(2)
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'minute-precision' }))
  })

  it('aligns FastFools QLI cached values and preserves their source rows', () => {
    const qli = parseFastFoolsQliFile(new TextEncoder().encode([
      '@FIELDS',
      'ITEM_VALUE,SAMPLE_TIME,NAME',
      '@ITEM_HISTORY',
      '109,"11-07-2026 09:49:36","THE_1_SEC:INS021.UNIT.CI_IprCurrentLine1/11-JUL-26 09:49:36.000/Value"',
      '92,"11-07-2026 09:49:37","THE_1_SEC:INS021.UNIT.CI_IprCurrentLine1/11-JUL-26 09:49:37.000/Value"',
    ].join('\r\n')), 'ITEM_HISTORY.qli')
    const timeline = buildUnifiedTimeline({
      sources: [source('qli', qli.relativePath, 'history-cache')],
      qli: [qli],
      maxExpandedMeasurementsPerSource: 2,
    })
    expect(timeline.items).toHaveLength(2)
    expect(timeline.items[0]).toMatchObject({
      sourceKind: 'history-cache', signal: 'INS021.UNIT.CI_IprCurrentLine1',
      detail: 'THE_1_SEC', engineeringValue: 109,
      source: { sourceId: 'qli', sourceRow: 4 },
      time: { original: '11-07-2026 09:49:36', normalized: '2026-07-11T09:49:36' },
    })
    expect(timeline.totalEvidenceCount).toBe(2)
  })

  it('isolates a Bachmann file with internal reversal from automatic cross-file ordering', () => {
    const normal = alarmFile()
    const reversed = alarmFile({ reversed: true })
    const timeline = buildUnifiedTimeline({
      sources: [
        source('normal', normal.sourceFile, 'bachmann-alarm'),
        source('reversed', reversed.sourceFile, 'bachmann-alarm'),
      ],
      bachmann: { alarms: [normal, reversed], states: [], pitch: [], trip: [], stats: [] },
    })
    const reversedItems = timeline.items.filter((item) => item.source.sourceId === 'reversed')
    expect(reversedItems.every((item) => !item.automaticOrderEligible)).toBe(true)
    expect(reversedItems.map((item) => item.sourceSequence)).toEqual([0, 1])
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'unsafe-order', severity: 'error' }))
  })

  it('does not fabricate absolute positions for Pitch rows whose original time is zero', () => {
    const timeline = buildUnifiedTimeline({
      sources: [source('pitch', 'Pitch_zero.bin', 'bachmann-pitch')],
      bachmann: {
        alarms: [], states: [], trip: [], stats: [],
        pitch: [{
          kind: 'pitch', sourceFile: 'Pitch_zero.bin', channelsVersion: 1, controllerCycleSeconds: 0.01,
          channels: [{ index: 0, name: 'PitchAngle', sourceName: 'PitchAngle', unit: 'rad', displayUnit: 'deg', dataType: 'REAL64' }],
          records: [0, 1].map((rowIndex) => ({
            sourceFile: 'Pitch_zero.bin', byteOffset: 4 + rowIndex * 16, rowIndex,
            values: Float64Array.of(rowIndex), originalTime: 0, relativeTime: 0,
          })),
          rowBytes: 16, trailingBytes: 0,
          qualities: [{ code: 'invalid-timestamp', severity: 'warning', message: '原始时间全部为 0。' }],
        }],
      },
    })
    expect(timeline.items).toHaveLength(0)
    expect(timeline.excluded.pitchRowsWithoutAbsoluteTime).toBe(2)
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'unplaced-records' }))
  })
})

const realScada = 'E:\\Monstx\\Desktop\\故障数据\\2026.08.03-BZ15变频器PDP故障\\beforefault015_2026-08-02-22-14-32.csv'
const realObserver = 'E:\\Monstx\\Desktop\\故障数据\\BZ21 2 2025-09-20 21#45#27 0x0081.flt'
const realObserverDev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.4.1（二期）\\devices\\inu_v2.0.dev'
const realBachmannFolder = 'E:\\Monstx\\Desktop\\故障数据\\2026-04-23 12-56-28 HG03'
const realSymbols = `${realBachmannFolder}\\symbols.xml`
const realAlarm = `${realBachmannFolder}\\Alarm_2025-06-05-13-54-30_57.bin`
const realState = `${realBachmannFolder}\\State_2025-06-05-14-11-22_69.bin`
const realPitch = `${realBachmannFolder}\\Pitch_2025-06-06-12-37-12_62.bin`
const realTrip = `${realBachmannFolder}\\Trip_2025-06-06-12-18-25_13.bin`
const realStats = `${realBachmannFolder}\\Stats_2025-06-06-10-36-00_10.bin`

describe.runIf([
  realScada, realObserver, realObserverDev, realSymbols, realAlarm, realState, realPitch, realTrip, realStats,
].every(existsSync))('真实 SCADA、HG03 与 Observer 组合时间线', () => {
  it('保留三类来源的原始定位并排除 HG03 零时间 Pitch', () => {
    const scada = parseScadaBeforeFault(readFileSync(realScada), realScada.replace(/^.*[\\/]/, ''), realScada)
    const definition = parseObserverDeviceDefinition(
      decodeObserverDefinition(readFileSync(realObserverDev)),
      realObserverDev,
    )
    const observer = parseObserverFault(readFileSync(realObserver), realObserver, definition)
    const xml = readFileSync(realSymbols, 'utf8')
    const alarm = parseBachmannAlarmFile(readFileSync(realAlarm), realAlarm, parseBachmannAlarmSymbols(xml))
    const state = parseBachmannStateFile(readFileSync(realState), realState, parseBachmannStateSymbols(xml))
    const pitch = parseBachmannNumericFile(readFileSync(realPitch), realPitch, parseBachmannNumericSymbols(xml, 'pitch'))
    const trip = parseBachmannNumericFile(readFileSync(realTrip), realTrip, parseBachmannNumericSymbols(xml, 'trip'))
    const stats = parseBachmannNumericFile(readFileSync(realStats), realStats, parseBachmannNumericSymbols(xml, 'stats'))
    const paths: Array<[string, string, DiagnosticSource['kind']]> = [
      ['real-scada', realScada, 'scada-before-fault'],
      ['real-observer', realObserver, 'observer-fault'],
      ['real-alarm', realAlarm, 'bachmann-alarm'],
      ['real-state', realState, 'bachmann-state'],
      ['real-pitch', realPitch, 'bachmann-pitch'],
      ['real-trip', realTrip, 'bachmann-trip'],
      ['real-stats', realStats, 'bachmann-stats'],
    ]
    const sources = paths.map(([id, path, kind]) => source(id, path, kind))
    const timeline = buildUnifiedTimeline({
      sources,
      scada: [scada],
      observer: [observer],
      bachmann: { alarms: [alarm], states: [state], pitch: [pitch], trip: [trip], stats: [stats] },
    })
    expect(timeline.sources.map((entry) => entry.id)).toEqual(expect.arrayContaining(paths.map(([id]) => id)))
    expect(timeline.items.find((entry) => entry.source.sourceId === 'real-scada' && entry.category === 'measurement')?.source.sourceRow).toBeTypeOf('number')
    expect(timeline.items.find((entry) => entry.source.sourceId === 'real-observer' && entry.category === 'measurement')?.source.byteOffset).toBeTypeOf('number')
    expect(timeline.items.find((entry) => entry.source.sourceId === 'real-alarm')?.source.byteOffset).toBe(4)
    expect(timeline.items.find((entry) => entry.source.sourceId === 'real-state')?.source.byteOffset).toBe(4)
    expect(timeline.items.some((entry) => entry.source.sourceId === 'real-trip')).toBe(true)
    expect(timeline.items.some((entry) => entry.source.sourceId === 'real-stats')).toBe(true)
    expect(timeline.items.some((entry) => entry.source.sourceId === 'real-pitch')).toBe(false)
    expect(timeline.excluded.pitchRowsWithoutAbsoluteTime).toBe(94)
    expect(timeline.warnings).toContainEqual(expect.objectContaining({ code: 'unplaced-records' }))
  })
})
