import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseFastFoolsHistoryCsv, parseFastFoolsQliFile } from '../src/diagnostics/history'
import { ObserverParseError, parseObserverFault } from '../src/diagnostics/observer'
import { buildUnifiedTimeline } from '../src/diagnostics/timeline'
import type { DiagnosticSource } from '../src/diagnostics/types'

const fastFoolsRoot = 'E:\\Monstx\\Desktop\\故障数据\\历史数据导出工具FastFools ExportHisData'
const qliPath = fastFoolsRoot + '\\temp\\ITEM_HISTORY.qli'
const largeHistoryPath = 'E:\\Monstx\\Desktop\\故障数据\\2026.04.22-HG03超速\\2026-04-04 19-18-18 HG03\\HG03-wind.csv'
const observerBatchRoot = 'E:\\Monstx\\Desktop\\故障数据\\2025.02.02-BZ19变频器总故障0x00DF\\机侧'

function measure<T>(parse: () => T): { value: T; milliseconds: number; heapDeltaBytes: number } {
  const heapBefore = process.memoryUsage().heapUsed
  const started = performance.now()
  const value = parse()
  return {
    value,
    milliseconds: performance.now() - started,
    heapDeltaBytes: process.memoryUsage().heapUsed - heapBefore,
  }
}

describe.runIf(existsSync(qliPath) && existsSync(largeHistoryPath))('本机真实大历史文件性能', () => {
  it('解析 QLI 缓存和 6 MB 级 CSV，并保留可审计的数量与性能记录', () => {
    const qli = measure(() => parseFastFoolsQliFile(readFileSync(qliPath), 'ITEM_HISTORY.qli', qliPath))
    const csv = measure(() => parseFastFoolsHistoryCsv(
      readFileSync(largeHistoryPath),
      'HG03-wind.csv',
      largeHistoryPath,
    ))
    const record = {
      qliBytes: statSync(qliPath).size,
      qliMilliseconds: Number(qli.milliseconds.toFixed(1)),
      qliHeapDeltaBytes: qli.heapDeltaBytes,
      qliValues: qli.value.historySeries.reduce((count, series) => count + series.values.length, 0),
      csvBytes: statSync(largeHistoryPath).size,
      csvMilliseconds: Number(csv.milliseconds.toFixed(1)),
      csvHeapDeltaBytes: csv.heapDeltaBytes,
      csvRows: csv.value.timestamps.length,
      csvSignals: csv.value.signals.length,
    }
    if (process.env.DIAGNOSTIC_PERF === '1') console.info('DIAGNOSTIC_PERF ' + JSON.stringify(record))

    expect(record.qliValues).toBeGreaterThanOrEqual(51_000)
    expect(record.csvRows).toBeGreaterThan(1_000)
    expect(record.csvSignals).toBeGreaterThan(0)
    expect(record.qliMilliseconds).toBeGreaterThan(0)
    expect(record.csvMilliseconds).toBeGreaterThan(0)
  })
})

describe.runIf(existsSync(observerBatchRoot))('本机真实 Observer 批量紧凑时间线', () => {
  it('逐文件拒绝坏录波，保留其余数组和触发事件，并约束案例总展开量', () => {
    const paths = readdirSync(observerBatchRoot)
      .filter((name) => name.toLowerCase().endsWith('.flt'))
      .map((name) => `${observerBatchRoot}\\${name}`)
    const parsed = measure(() => paths.map((path) => {
      try {
        return { path, record: parseObserverFault(readFileSync(path), path) }
      } catch (error) {
        return {
          path,
          errorCode: error instanceof ObserverParseError ? error.code : 'unexpected-error',
        }
      }
    }))
    const accepted = parsed.value.filter((item): item is {
      path: string
      record: ReturnType<typeof parseObserverFault>
    } => 'record' in item)
    const rejected = parsed.value.filter((item) => 'errorCode' in item)
    const records = accepted.map((item) => item.record)
    const sources: DiagnosticSource[] = accepted.map((item, index) => ({
      id: `observer-batch-${index}`,
      name: item.path.split('\\').at(-1) || item.path,
      relativePath: item.path,
      kind: 'observer-fault',
      size: statSync(item.path).size,
      qualities: [],
    }))
    const measured = measure(() => buildUnifiedTimeline({
      sources,
      observer: records,
      maxExpandedMeasurementsPerSource: 20_000,
      maxExpandedMeasurementsTotal: 20_000,
    }))
    const measurementCount = measured.value.items.filter((item) => item.category === 'measurement').length
    const triggerCount = measured.value.items.filter((item) => item.category === 'fault-marker').length
    const rawSampleCount = records.reduce((sum, record) =>
      sum + record.channels.reduce((channelSum, channel) => channelSum + channel.raw.length, 0), 0)

    if (process.env.DIAGNOSTIC_PERF === '1') console.info('OBSERVER_BATCH_PERF ' + JSON.stringify({
      discoveredFiles: paths.length,
      files: records.length,
      rejectedFiles: rejected.length,
      rejectedCodes: [...new Set(rejected.map((item) => item.errorCode))],
      rawSampleCount,
      expandedMeasurements: measurementCount,
      totalEvidenceCount: measured.value.totalEvidenceCount,
      compactedSources: measured.value.compactedMeasurements.length,
      parseMilliseconds: Number(parsed.milliseconds.toFixed(1)),
      parseHeapDeltaBytes: parsed.heapDeltaBytes,
      timelineMilliseconds: Number(measured.milliseconds.toFixed(1)),
      timelineHeapDeltaBytes: measured.heapDeltaBytes,
    }))

    expect(paths.length).toBeGreaterThan(200)
    expect(records.length).toBeGreaterThan(200)
    expect(rejected.length).toBeGreaterThan(0)
    expect(rejected.map((item) => item.errorCode)).toContain('empty-file')
    expect(rejected.map((item) => item.errorCode)).toContain('unsupported-format')
    expect(records.every((record) => record.channels.every((channel) => channel.raw.length === record.header.sampleLength))).toBe(true)
    expect(triggerCount).toBe(records.length)
    expect(measurementCount).toBeLessThanOrEqual(20_000)
    expect(measured.value.totalEvidenceCount).toBe(rawSampleCount + records.length)
    expect(measured.value.compactedMeasurements.length).toBeGreaterThan(0)
  })
})
