import type {
  BachmannAlarmFile,
  BachmannNumericFile,
  BachmannStateFile,
} from './bachmann'
import type { ObserverFaultRecord } from './observer'
import { observerTimeMs } from './observer'
import type { ScadaBeforeFaultFile, ScadaTimestamp } from './scada'
import type { FastFoolsHistoryFile, FastFoolsQliFile } from './history'
import type {
  DiagnosticEvidence,
  DiagnosticQuality,
  DiagnosticSource,
  DiagnosticSourceKind,
  EvidenceFactKind,
  EvidenceLocation,
  EvidenceTime,
} from './types'

export type TimelineCategory = 'fault-marker' | 'alarm' | 'state' | 'measurement'

export interface ClockOffsets {
  /** 针对一个原文件的附加偏移，单位毫秒。 */
  sources?: Record<string, number>
  /** 针对一个设备组的偏移，单位毫秒；与文件偏移相加。 */
  devices?: Record<string, number>
}

export interface TimelineEvidence extends DiagnosticEvidence<number | string | boolean> {
  category: TimelineCategory
  sourceKind: DiagnosticSourceKind
  label: string
  detail?: string
  severity?: string
  sourceSequence: number
  /** false 表示只能保留原文件顺序，不能与其他文件宣称先后关系。 */
  automaticOrderEligible: boolean
  deviceKey?: string
  /** 同一调整后时刻的证据数；同刻不代表能判断因果先后。 */
  coincidentCount: number
}

export interface TimelineSourceSummary {
  id: string
  name: string
  relativePath: string
  kind: DiagnosticSourceKind
  device?: string
  deviceKey?: string
  itemCount: number
  expandedItemCount: number
  clockOffsetMs: number
  automaticOrderEligible: boolean
  qualities: DiagnosticQuality[]
}

export interface TimelineWarning {
  code: 'clock-adjusted' | 'minute-precision' | 'unsafe-order' | 'unplaced-records' | 'fault-marker-conflict' | 'case-turbine-conflict' | 'case-boundary-conflict' | 'measurement-compacted'
  severity: 'info' | 'warning' | 'error'
  message: string
  sourceIds: string[]
}

export interface UnifiedTimeline {
  items: TimelineEvidence[]
  /** 当前为表格/筛选而展开的证据行数；压缩测量仍计入 totalEvidenceCount。 */
  expandedEvidenceCount: number
  totalEvidenceCount: number
  sources: TimelineSourceSummary[]
  warnings: TimelineWarning[]
  compactedMeasurements: Array<{
    sourceId: string
    sourceName: string
    sampleCount: number
    signalCount: number
    evidenceCount: number
    precisionMs?: number
  }>
  excluded: {
    pitchRowsWithoutAbsoluteTime: number
  }
}

export interface TimelineInputs {
  sources?: DiagnosticSource[]
  scada?: ScadaBeforeFaultFile[]
  history?: FastFoolsHistoryFile[]
  qli?: FastFoolsQliFile[]
  bachmann?: {
    alarms: BachmannAlarmFile[]
    states: BachmannStateFile[]
    pitch: BachmannNumericFile[]
    trip: BachmannNumericFile[]
    stats: BachmannNumericFile[]
  }
  observer?: ObserverFaultRecord[]
  offsets?: ClockOffsets
  /** 每个来源最多展开的测量单元格数；超出后保留 TypedArray 序列，不生成数百万行对象。 */
  maxExpandedMeasurementsPerSource?: number
  /** 整个案例最多展开的测量单元格数；防止许多小来源合计生成数百万个证据对象。 */
  maxExpandedMeasurementsTotal?: number
}

interface SourceContext {
  id: string
  name: string
  relativePath: string
  kind: DiagnosticSourceKind
  device?: string
  deviceKey?: string
  qualities: DiagnosticQuality[]
  automaticOrderEligible: boolean
}

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/

function pathName(path: string): string {
  return path.replace(/^.*[\\/]/, '')
}

function fallbackSourceId(path: string): string {
  let hash = 2166136261
  for (let index = 0; index < path.length; index += 1) {
    hash ^= path.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `timeline-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * 将无时区的设备本地时间投影到可比较的数轴。这里使用 Date.UTC 只是避免宿主时区参与计算，
 * 不把设备时间宣称为 UTC。
 */
export function wallClockMilliseconds(value: string): number | undefined {
  const match = value.match(WALL_CLOCK)
  if (!match) return undefined
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = ''] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = Number(secondText)
  const milliseconds = Number(fraction.padEnd(3, '0'))
  const result = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds)
  const check = new Date(result)
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day || check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second ||
    check.getUTCMilliseconds() !== milliseconds
  ) return undefined
  return result
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0')
}

export function formatWallClock(milliseconds: number, precisionMs = 1_000): string {
  const wholeMilliseconds = Math.floor(milliseconds)
  const date = new Date(wholeMilliseconds)
  const base = `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  if (precisionMs >= 60_000 && milliseconds % 60_000 === 0) return base
  const seconds = `:${pad(date.getUTCSeconds())}`
  if (precisionMs >= 1_000 && milliseconds % 1_000 === 0) return base + seconds
  const subMillisecond = milliseconds - wholeMilliseconds
  if (precisionMs >= 1 && subMillisecond === 0) {
    return `${base}${seconds}.${pad(date.getUTCMilliseconds(), 3)}`
  }
  // Observer 可达到 0.5 ms。Date 会截断小数毫秒，因此这里显式保留到微秒；
  // precisionMs 仍记录真实采样精度，六位小数不代表设备具有 1 µs 精度。
  const microseconds = Math.round((date.getUTCMilliseconds() + subMillisecond) * 1_000)
  return `${base}${seconds}.${pad(microseconds, 6)}`
}

function contextFor(
  path: string,
  kind: DiagnosticSourceKind,
  knownSources: DiagnosticSource[],
  device?: string,
  deviceKey?: string,
  qualities: DiagnosticQuality[] = [],
  automaticOrderEligible = true,
): SourceContext {
  const exact = knownSources.find((source) => source.relativePath === path)
  const byName = exact ?? knownSources.find((source) => source.name === pathName(path) && source.kind === kind)
  return {
    id: byName?.id ?? fallbackSourceId(path),
    name: byName?.name ?? pathName(path),
    relativePath: byName?.relativePath ?? path,
    kind,
    device,
    deviceKey,
    qualities: [...(byName?.qualities ?? []), ...qualities],
    automaticOrderEligible,
  }
}

function offsetFor(context: SourceContext, offsets: ClockOffsets): number {
  const sourceOffset = offsets.sources?.[context.id] ?? 0
  const deviceOffset = context.deviceKey ? offsets.devices?.[context.deviceKey] ?? 0 : 0
  return sourceOffset + deviceOffset
}

function evidenceTime(
  original: string,
  originalWallClockMs: number,
  precisionMs: number,
  context: SourceContext,
  offsets: ClockOffsets,
  displayResolutionMs = precisionMs,
): EvidenceTime {
  const clockOffsetMs = offsetFor(context, offsets)
  const normalizedWallClockMs = originalWallClockMs + clockOffsetMs
  return {
    original,
    normalized: formatWallClock(normalizedWallClockMs, displayResolutionMs),
    originalWallClockMs,
    normalizedWallClockMs,
    clockOffsetMs,
    displayResolutionMs,
    precisionMs,
  }
}

function location(context: SourceContext, values: Omit<EvidenceLocation, 'sourceId' | 'fileName'>): EvidenceLocation {
  return { sourceId: context.id, fileName: context.relativePath, ...values }
}

function item(
  context: SourceContext,
  offsets: ClockOffsets,
  values: Omit<TimelineEvidence, 'sourceKind' | 'automaticOrderEligible' | 'coincidentCount' | 'device' | 'deviceKey'>,
): TimelineEvidence {
  return {
    ...values,
    sourceKind: context.kind,
    automaticOrderEligible: context.automaticOrderEligible,
    device: context.device,
    deviceKey: context.deviceKey,
    coincidentCount: 1,
    time: values.time && evidenceTime(
      values.time.original,
      values.time.originalWallClockMs,
      values.time.precisionMs ?? 1_000,
      context,
      offsets,
      values.time.displayResolutionMs,
    ),
  }
}

function sourceTime(timestamp: ScadaTimestamp, context: SourceContext, offsets: ClockOffsets): EvidenceTime {
  return evidenceTime(timestamp.original, timestamp.localTimeMs, timestamp.precisionMs, context, offsets)
}

function scadaItems(
  file: ScadaBeforeFaultFile,
  known: DiagnosticSource[],
  offsets: ClockOffsets,
  expandMeasurements = true,
): {
  context: SourceContext
  items: TimelineEvidence[]
} {
  const device = file.turbine ? `SCADA ${file.turbine}` : 'SCADA'
  const context = contextFor(
    file.relativePath,
    'scada-before-fault',
    known,
    device,
    `${file.turbine ?? 'unknown'}:scada`,
    file.qualities,
    !file.qualities.some((quality) => quality.code === 'time-reversal'),
  )
  const result: TimelineEvidence[] = []
  if (file.faultMarker) {
    const marker = file.faultMarker
    result.push(item(context, offsets, {
      id: `${context.id}:fault-marker`,
      category: 'fault-marker',
      factKind: 'event',
      label: 'SCADA 声明故障时刻',
      detail: marker.exactSample ? '精确落在趋势样本上' : '时间线索未精确落在秒级样本上',
      source: location(context, {
        locator: marker.source === 'metadata'
          ? `CSV 第 ${file.metadata.faultTimeRow ?? '?'} 行`
          : '文件名时间线索',
        sourceRow: marker.source === 'metadata' ? file.metadata.faultTimeRow : undefined,
        sampleIndex: marker.sampleIndex,
      }),
      time: sourceTime(marker.time, context, offsets),
      turbine: file.turbine,
      rawValue: marker.time.original,
      engineeringValue: marker.time.canonical,
      qualities: marker.exactSample ? [] : [{
        code: 'sampling-uncertain', severity: 'warning',
        message: '故障时刻不是可证明的精确样本点。',
      }],
      sourceSequence: -1,
    }))
  }
  for (let eventIndex = 0; eventIndex < (file.eventSection?.events.length ?? 0); eventIndex += 1) {
    const event = file.eventSection!.events[eventIndex]
    result.push(item(context, offsets, {
      id: `${context.id}:event:${event.sourceRow}`,
      category: 'alarm',
      factKind: 'event',
      label: event.name || event.itemName || 'SCADA 报警事件',
      detail: event.itemName || undefined,
      severity: event.brakeLevel || undefined,
      source: location(context, { locator: `CSV 第 ${event.sourceRow} 行`, sourceRow: event.sourceRow }),
      time: sourceTime(event.time, context, offsets),
      turbine: event.turbine || file.turbine,
      originalName: event.itemName || undefined,
      rawValue: event.brakeLevel,
      qualities: [],
      sourceSequence: eventIndex,
    }))
  }
  if (!expandMeasurements) return { context, items: result }
  const invalidByCell = new Map(file.trend.invalidCells.map((invalid) => [
    `${invalid.sourceRow}:${invalid.columnIndex}`,
    invalid,
  ]))
  for (let sampleIndex = 0; sampleIndex < file.trend.timestamps.length; sampleIndex += 1) {
    const timestamp = file.trend.timestamps[sampleIndex]
    const sourceRow = file.trend.sourceRows[sampleIndex]
    for (const column of file.trend.columns) {
      const value = column.values[sampleIndex]
      const invalid = invalidByCell.get(`${sourceRow}:${column.index}`)
      const qualities: DiagnosticQuality[] = invalid ? [{
        code: invalid.kind === 'missing' ? 'missing-value' : 'nonnumeric-value',
        severity: 'warning',
        message: invalid.kind === 'missing' ? '原单元格为空。' : `原单元格“${invalid.rawValue}”不是有限数值。`,
      }] : []
      result.push(item(context, offsets, {
        id: `${context.id}:sample:${sampleIndex}:${column.index}`,
        category: 'measurement',
        factKind: 'measurement',
        label: column.name,
        source: location(context, {
          locator: `CSV 第 ${sourceRow} 行，第 ${column.index + 1} 列`,
          sourceRow,
          sampleIndex,
          columnIndex: column.index,
        }),
        time: sourceTime(timestamp, context, offsets),
        turbine: file.turbine,
        signal: column.name,
        originalName: column.rawName,
        rawValue: invalid ? invalid.rawValue : value,
        engineeringValue: Number.isFinite(value) ? value : undefined,
        unit: column.unit,
        samplePeriodMs: file.trend.samplePeriodMs,
        qualities,
        sourceSequence: sampleIndex * file.trend.columns.length + column.index,
      }))
    }
  }
  return { context, items: result }
}

function historyItems(
  file: FastFoolsHistoryFile,
  known: DiagnosticSource[],
  offsets: ClockOffsets,
  expandMeasurements: boolean,
): {
  context: SourceContext
  items: TimelineEvidence[]
} {
  const device = file.turbine ? `历史趋势 ${file.turbine}` : '历史趋势'
  const context = contextFor(
    file.relativePath,
    'history-export',
    known,
    device,
    `${file.turbine ?? 'unknown'}:history`,
    file.qualities,
    file.reversedTimestampCount === 0,
  )
  const invalidByCell = new Map(file.invalidCells.map((invalid) => [
    `${invalid.sourceRow}:${invalid.columnIndex}`,
    invalid,
  ]))
  const result: TimelineEvidence[] = []
  if (!expandMeasurements) return { context, items: result }
  for (let sampleIndex = 0; sampleIndex < file.timestamps.length; sampleIndex += 1) {
    const timestamp = file.timestamps[sampleIndex]
    const sourceRow = file.sourceRows[sampleIndex]
    for (const signal of file.signals) {
      const value = signal.values[sampleIndex]
      const invalid = invalidByCell.get(`${sourceRow}:${signal.index}`)
      result.push(item(context, offsets, {
        id: `${context.id}:sample:${sampleIndex}:${signal.index}`,
        category: 'measurement',
        factKind: 'measurement',
        label: signal.description || signal.pointName,
        detail: signal.pointName,
        source: location(context, {
          locator: `CSV 第 ${sourceRow} 行，第 ${signal.index + 1} 列`,
          sourceRow,
          sampleIndex,
          columnIndex: signal.index,
        }),
        time: sourceTime(timestamp, context, offsets),
        turbine: file.turbine,
        signal: signal.pointName,
        originalName: signal.rawHeader,
        rawValue: invalid ? invalid.rawValue : value,
        engineeringValue: Number.isFinite(value) ? value : undefined,
        unit: signal.unit,
        samplePeriodMs: file.samplePeriodMs,
        qualities: invalid ? [{
          code: invalid.kind === 'missing' ? 'missing-value' : 'nonnumeric-value',
          severity: 'warning',
          message: invalid.kind === 'missing' ? '原单元格为空。' : `原单元格“${invalid.rawValue}”不是有限数值。`,
        }] : [],
        sourceSequence: sampleIndex * file.signals.length + signal.index,
      }))
    }
  }
  return { context, items: result }
}

function qliItems(
  file: FastFoolsQliFile,
  known: DiagnosticSource[],
  offsets: ClockOffsets,
  expandMeasurements: boolean,
): { context: SourceContext; items: TimelineEvidence[] } {
  const seriesQualities = file.historySeries.flatMap((series) => series.qualities)
  const context = contextFor(
    file.relativePath,
    'history-cache',
    known,
    'FastFools 本地缓存',
    'fastfools-cache',
    [...file.qualities, ...seriesQualities],
    !seriesQualities.some((quality) => quality.code === 'time-reversal'),
  )
  const items: TimelineEvidence[] = []
  if (!expandMeasurements) return { context, items }
  for (const series of file.historySeries) {
    for (let sampleIndex = 0; sampleIndex < series.timestamps.length; sampleIndex += 1) {
      const timestamp = series.timestamps[sampleIndex]
      const value = series.values[sampleIndex]
      const sourceRow = series.sourceRows[sampleIndex]
      items.push(item(context, offsets, {
        id: `${context.id}:${series.group}:${series.pointName}:${sampleIndex}`,
        category: 'measurement',
        factKind: 'measurement',
        label: series.pointName,
        detail: series.group,
        source: location(context, {
          locator: `QLI 第 ${sourceRow} 行 · ${series.group} · ${series.pointName}`,
          sourceRow,
          sampleIndex,
        }),
        time: sourceTime(timestamp, context, offsets),
        turbine: series.turbine,
        signal: series.pointName,
        originalName: series.pointName,
        rawValue: value,
        engineeringValue: Number.isFinite(value) ? value : undefined,
        samplePeriodMs: series.samplePeriodMs,
        qualities: series.qualities,
        sourceSequence: sampleIndex,
      }))
    }
  }
  return { context, items }
}

function bachmannContext(
  sourceFile: string,
  kind: DiagnosticSourceKind,
  known: DiagnosticSource[],
  qualities: DiagnosticQuality[],
): SourceContext {
  const unsafe = qualities.some((quality) => quality.code === 'time-conflict' || quality.code === 'time-reversal')
  return contextFor(sourceFile, kind, known, 'Bachmann 主控', 'bachmann-controller', qualities, !unsafe)
}

function absoluteTime(
  original: string,
  milliseconds: number,
  precisionMs: number,
  context: SourceContext,
  offsets: ClockOffsets,
  displayResolutionMs = precisionMs,
): EvidenceTime {
  return evidenceTime(
    original,
    milliseconds,
    Math.max(Number.EPSILON, precisionMs),
    context,
    offsets,
    Math.max(Number.EPSILON, displayResolutionMs),
  )
}

function bachmannAlarmItems(file: BachmannAlarmFile, known: DiagnosticSource[], offsets: ClockOffsets) {
  const context = bachmannContext(file.sourceFile, 'bachmann-alarm', known, file.qualities)
  const items = file.records.map((record, recordIndex) => item(context, offsets, {
    id: `${context.id}:alarm:${record.byteOffset}`,
    category: 'alarm',
    factKind: 'event' as EvidenceFactKind,
    label: record.definition.displayName || record.definition.name,
    detail: record.raised ? record.definition.description || undefined : '报警清除',
    severity: record.definition.level,
    source: location(context, {
      locator: `字节 ${record.byteOffset}，记录 ${recordIndex + 1}`,
      byteOffset: record.byteOffset,
      recordIndex,
    }),
    time: absoluteTime(
      record.controllerLocalTimestamp,
      record.controllerLocalMilliseconds,
      1,
      context,
      offsets,
    ),
    signal: record.definition.name,
    originalName: record.definition.name,
    rawValue: record.rawIndex,
    engineeringValue: record.raised,
    qualities: [],
    sourceSequence: recordIndex,
  }))
  return { context, items }
}

function bachmannStateItems(file: BachmannStateFile, known: DiagnosticSource[], offsets: ClockOffsets) {
  const context = bachmannContext(file.sourceFile, 'bachmann-state', known, file.qualities)
  const items = file.records.map((record, recordIndex) => item(context, offsets, {
    id: `${context.id}:state:${record.byteOffset}`,
    category: 'state',
    factKind: 'event' as EvidenceFactKind,
    label: `${record.machine.name} → ${record.displayStateName}`,
    detail: record.stateName,
    source: location(context, {
      locator: `字节 ${record.byteOffset}，记录 ${recordIndex + 1}`,
      byteOffset: record.byteOffset,
      recordIndex,
    }),
    time: absoluteTime(
      record.controllerLocalTimestamp,
      record.controllerLocalMilliseconds,
      1,
      context,
      offsets,
    ),
    signal: record.machine.channelName,
    originalName: record.stateName,
    rawValue: record.stateIndex,
    engineeringValue: record.stateName,
    qualities: [],
    sourceSequence: recordIndex,
  }))
  return { context, items }
}

function bachmannNumericItems(
  file: BachmannNumericFile,
  known: DiagnosticSource[],
  offsets: ClockOffsets,
  expandMeasurements = true,
) {
  const kind = `bachmann-${file.kind}` as DiagnosticSourceKind
  const context = bachmannContext(file.sourceFile, kind, known, file.qualities)
  const items: TimelineEvidence[] = []
  if (file.kind === 'pitch' || !expandMeasurements) return { context, items }
  for (const record of file.records) {
    if (!record.controllerLocalTimestamp) continue
    for (const channel of file.channels) {
      const value = record.values[channel.index]
      items.push(item(context, offsets, {
        id: `${context.id}:${record.rowIndex}:${channel.index}`,
        category: 'measurement',
        factKind: 'measurement',
        label: channel.name,
        detail: channel.statistic,
        source: location(context, {
          locator: `字节 ${record.byteOffset}，第 ${record.rowIndex + 1} 行，通道 ${channel.index + 1}`,
          byteOffset: record.byteOffset,
          recordIndex: record.rowIndex,
          columnIndex: channel.index,
        }),
        time: absoluteTime(
          record.controllerLocalTimestamp,
          record.originalTime,
          file.controllerCycleSeconds * 1_000,
          context,
          offsets,
        ),
        signal: channel.name,
        originalName: channel.sourceName,
        rawValue: value,
        engineeringValue: value,
        unit: channel.unit || undefined,
        samplePeriodMs: file.controllerCycleSeconds * 1_000,
        qualities: [],
        sourceSequence: record.rowIndex * file.channels.length + channel.index,
      }))
    }
  }
  return { context, items }
}

function observerItems(
  record: ObserverFaultRecord,
  known: DiagnosticSource[],
  offsets: ClockOffsets,
  expandMeasurements = true,
) {
  const device = `${record.header.side === 'grid' ? '网侧' : '机侧'} ${record.header.deviceId}`
  const deviceKey = `${record.turbine ?? 'unknown'}:${record.header.deviceId}`
  const context = contextFor(record.fileName, 'observer-fault', known, device, deviceKey, record.qualities)
  const triggerMs = wallClockMilliseconds(record.header.timestamp)
  if (triggerMs == null) return { context, items: [] as TimelineEvidence[] }
  const triggerTime = absoluteTime(record.header.timestamp, triggerMs, 1_000, context, offsets)
  const result: TimelineEvidence[] = [item(context, offsets, {
    id: `${context.id}:trigger`,
    category: 'fault-marker',
    factKind: 'event',
    label: `Observer 触发 ${record.header.faultCodeHex}`,
    detail: `${record.header.side === 'grid' ? '网侧 AFE' : '机侧 INU'} · ${record.header.deviceId}`,
    source: location(context, {
      locator: `文件头触发点，样本 ${record.header.triggerSampleIndex}`,
      sampleIndex: record.header.triggerSampleIndex,
    }),
    time: triggerTime,
    turbine: record.turbine,
    rawValue: record.header.faultCode,
    engineeringValue: record.header.faultCodeHex,
    samplePeriodMs: record.header.samplePeriodMs,
    qualities: [],
    sourceSequence: -1,
  })]
  if (!expandMeasurements) return { context, items: result }
  for (const channel of record.channels) {
    for (let sampleIndex = 0; sampleIndex < record.header.sampleLength; sampleIndex += 1) {
      const relativeMs = observerTimeMs(record, sampleIndex)
      const originalWallClockMs = triggerMs + relativeMs
      const original = formatWallClock(originalWallClockMs, record.header.samplePeriodMs)
      result.push(item(context, offsets, {
        id: `${context.id}:sample:${sampleIndex}:${channel.index}`,
        category: 'measurement',
        factKind: 'measurement',
        label: channel.definition?.hint || channel.definition?.name || channel.addressHex,
        detail: `${relativeMs >= 0 ? '+' : ''}${relativeMs} ms（相对触发）`,
        source: location(context, {
          locator: `样本 ${sampleIndex}，通道 ${channel.index + 1}，字节 ${record.header.dataOffset + channel.index * record.header.sampleLength * 4 + sampleIndex * 4}`,
          byteOffset: record.header.dataOffset + channel.index * record.header.sampleLength * 4 + sampleIndex * 4,
          sampleIndex,
          columnIndex: channel.index,
        }),
        time: absoluteTime(original, originalWallClockMs, 1_000, context, offsets, record.header.samplePeriodMs),
        turbine: record.turbine,
        signal: channel.definition?.name || channel.addressHex,
        originalName: channel.addressHex,
        rawValue: channel.raw[sampleIndex],
        engineeringValue: channel.engineering[sampleIndex],
        unit: channel.definition?.unit || undefined,
        samplePeriodMs: record.header.samplePeriodMs,
        qualities: channel.qualities,
        definition: channel.definition ? {
          sourceId: fallbackSourceId(record.definitionFileName || `${record.header.deviceId}.dev`),
          fileName: record.definitionFileName || `${record.header.deviceId}.dev`,
          locator: `地址 ${channel.addressHex}`,
        } : undefined,
        sourceSequence: sampleIndex * record.channels.length + channel.index,
      }))
    }
  }
  return { context, items: result }
}

function timelineComparator(left: TimelineEvidence, right: TimelineEvidence): number {
  if (left.automaticOrderEligible !== right.automaticOrderEligible) {
    return left.automaticOrderEligible ? -1 : 1
  }
  if (!left.automaticOrderEligible) {
    const sourceDelta = left.source.sourceId.localeCompare(right.source.sourceId)
    if (sourceDelta) return sourceDelta
    return left.sourceSequence - right.sourceSequence || left.id.localeCompare(right.id)
  }
  const timeDelta = (left.time?.normalizedWallClockMs ?? 0) - (right.time?.normalizedWallClockMs ?? 0)
  if (timeDelta) return timeDelta
  const sourceDelta = left.source.sourceId.localeCompare(right.source.sourceId)
  if (sourceDelta) return sourceDelta
  return left.sourceSequence - right.sourceSequence || left.id.localeCompare(right.id)
}

function markCoincident(items: TimelineEvidence[]) {
  let start = 0
  while (start < items.length) {
    if (!items[start].automaticOrderEligible) {
      start += 1
      continue
    }
    let end = start + 1
    while (
      end < items.length && items[end].automaticOrderEligible &&
      items[end].time?.normalizedWallClockMs === items[start].time?.normalizedWallClockMs
    ) end += 1
    const count = end - start
    if (count > 1) {
      for (let index = start; index < end; index += 1) items[index].coincidentCount = count
    }
    start = end
  }
}

function uniqueQualities(qualities: DiagnosticQuality[]): DiagnosticQuality[] {
  const seen = new Set<string>()
  return qualities.filter((quality) => {
    const key = `${quality.code}\u0000${quality.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 构建跨来源时间线。函数只产生派生视图，不修改任何解析器中的原始时间或记录顺序。 */
export function buildUnifiedTimeline(inputs: TimelineInputs): UnifiedTimeline {
  const known = inputs.sources ?? []
  const offsets = inputs.offsets ?? {}
  const expansionLimit = inputs.maxExpandedMeasurementsPerSource ?? Number.POSITIVE_INFINITY
  const totalExpansionLimit = inputs.maxExpandedMeasurementsTotal ?? Number.POSITIVE_INFINITY
  let expandedMeasurementCount = 0
  const shouldExpandMeasurements = (evidenceCount: number): boolean => {
    const expand = evidenceCount <= expansionLimit &&
      expandedMeasurementCount + evidenceCount <= totalExpansionLimit
    if (expand) expandedMeasurementCount += evidenceCount
    return expand
  }
  const collected: Array<{ context: SourceContext; items: TimelineEvidence[] }> = []
  const compactedMeasurements: UnifiedTimeline['compactedMeasurements'] = []
  for (const file of inputs.scada ?? []) {
    const evidenceCount = file.trend.timestamps.length * file.trend.columns.length
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = scadaItems(file, known, offsets, expand)
    collected.push(entry)
    if (!expand) compactedMeasurements.push({
      sourceId: entry.context.id,
      sourceName: entry.context.name,
      sampleCount: file.trend.timestamps.length,
      signalCount: file.trend.columns.length,
      evidenceCount,
      precisionMs: file.trend.timestamps[0]?.precisionMs,
    })
  }
  for (const file of inputs.history ?? []) {
    const evidenceCount = file.timestamps.length * file.signals.length
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = historyItems(file, known, offsets, expand)
    collected.push(entry)
    if (!expand) compactedMeasurements.push({
      sourceId: entry.context.id,
      sourceName: entry.context.name,
      sampleCount: file.timestamps.length,
      signalCount: file.signals.length,
      evidenceCount,
      precisionMs: file.timestamps[0]?.precisionMs,
    })
  }
  for (const file of inputs.qli ?? []) {
    const evidenceCount = file.historySeries.reduce((sum, series) => sum + series.values.length, 0)
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = qliItems(file, known, offsets, expand)
    collected.push(entry)
    if (!expand) {
      for (const series of file.historySeries) compactedMeasurements.push({
        sourceId: entry.context.id,
        sourceName: entry.context.name,
        sampleCount: series.values.length,
        signalCount: 1,
        evidenceCount: series.values.length,
        precisionMs: series.timestamps[0]?.precisionMs,
      })
    }
  }
  for (const file of inputs.bachmann?.alarms ?? []) collected.push(bachmannAlarmItems(file, known, offsets))
  for (const file of inputs.bachmann?.states ?? []) collected.push(bachmannStateItems(file, known, offsets))
  for (const file of inputs.bachmann?.trip ?? []) {
    const evidenceCount = file.records.length * file.channels.length
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = bachmannNumericItems(file, known, offsets, expand)
    collected.push(entry)
    if (!expand) compactedMeasurements.push({
      sourceId: entry.context.id, sourceName: entry.context.name,
      sampleCount: file.records.length, signalCount: file.channels.length, evidenceCount,
      precisionMs: file.controllerCycleSeconds * 1_000,
    })
  }
  for (const file of inputs.bachmann?.stats ?? []) {
    const evidenceCount = file.records.length * file.channels.length
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = bachmannNumericItems(file, known, offsets, expand)
    collected.push(entry)
    if (!expand) compactedMeasurements.push({
      sourceId: entry.context.id, sourceName: entry.context.name,
      sampleCount: file.records.length, signalCount: file.channels.length, evidenceCount,
      precisionMs: file.controllerCycleSeconds * 1_000,
    })
  }
  for (const record of inputs.observer ?? []) {
    const evidenceCount = record.header.sampleLength * record.channels.length
    const expand = shouldExpandMeasurements(evidenceCount)
    const entry = observerItems(record, known, offsets, expand)
    collected.push(entry)
    if (!expand) compactedMeasurements.push({
      sourceId: entry.context.id, sourceName: entry.context.name,
      sampleCount: record.header.sampleLength, signalCount: record.channels.length, evidenceCount,
      precisionMs: record.header.samplePeriodMs,
    })
  }

  let pitchRowsWithoutAbsoluteTime = 0
  for (const file of inputs.bachmann?.pitch ?? []) {
    pitchRowsWithoutAbsoluteTime += file.records.filter((record) => record.originalTime === 0 || !record.controllerLocalTimestamp).length
    collected.push(bachmannNumericItems(file, known, offsets))
  }

  const items = collected.flatMap((entry) => entry.items).sort(timelineComparator)
  markCoincident(items)

  const sourceContexts = new Map<string, SourceContext>()
  for (const entry of collected) sourceContexts.set(entry.context.id, entry.context)
  const compactedBySource = new Map<string, number>()
  for (const entry of compactedMeasurements) {
    compactedBySource.set(entry.sourceId, (compactedBySource.get(entry.sourceId) ?? 0) + entry.evidenceCount)
  }
  const sources = [...sourceContexts.values()].map((context): TimelineSourceSummary => {
    const expandedItemCount = items.filter((item) => item.source.sourceId === context.id).length
    return {
    id: context.id,
    name: context.name,
    relativePath: context.relativePath,
    kind: context.kind,
    device: context.device,
    deviceKey: context.deviceKey,
    itemCount: expandedItemCount + (compactedBySource.get(context.id) ?? 0),
    expandedItemCount,
    clockOffsetMs: offsetFor(context, offsets),
    automaticOrderEligible: context.automaticOrderEligible,
    qualities: uniqueQualities(context.qualities),
    }
  })

  const warnings: TimelineWarning[] = []
  const adjusted = sources.filter((source) => source.clockOffsetMs !== 0)
  if (adjusted.length) warnings.push({
    code: 'clock-adjusted', severity: 'info', sourceIds: adjusted.map((source) => source.id),
    message: `${adjusted.length} 个来源已应用人工时钟偏移；原始墙上时间仍永久保留。`,
  })
  const minuteSources = sources.filter((source) => items.some((item) =>
    item.source.sourceId === source.id && (item.time?.precisionMs ?? 0) >= 60_000,
  ) || compactedMeasurements.some((entry) =>
    entry.sourceId === source.id && (entry.precisionMs ?? 0) >= 60_000,
  ))
  if (minuteSources.length) warnings.push({
    code: 'minute-precision', severity: 'warning', sourceIds: minuteSources.map((source) => source.id),
    message: `${minuteSources.length} 个来源只证明到分钟，同一分钟内的记录不能据此判断秒级先后。`,
  })
  const unsafe = sources.filter((source) => !source.automaticOrderEligible)
  if (unsafe.length) warnings.push({
    code: 'unsafe-order', severity: 'error', sourceIds: unsafe.map((source) => source.id),
    message: `${unsafe.length} 个来源内部出现时间回退；这些记录仅保留原文件顺序，已从自动跨文件排序中隔离。`,
  })
  if (pitchRowsWithoutAbsoluteTime) warnings.push({
    code: 'unplaced-records', severity: 'warning', sourceIds: sources.filter((source) => source.kind === 'bachmann-pitch').map((source) => source.id),
    message: `${pitchRowsWithoutAbsoluteTime} 条 Pitch 记录没有可证明的绝对时间，未伪造时间放入跨来源时间线；仍可在变桨记录页按原行分析。`,
  })
  if (compactedMeasurements.length) warnings.push({
    code: 'measurement-compacted', severity: 'info',
    sourceIds: compactedMeasurements.map((entry) => entry.sourceId),
    message: `${compactedMeasurements.length} 个测量来源因单来源或案例总展开上限保留为紧凑 TypedArray 序列，未生成海量证据对象；原始样本未丢失。`,
  })
  const markers = items.filter((entry) => entry.category === 'fault-marker' && entry.automaticOrderEligible)
  const turbines = [...new Set(markers.map((marker) => marker.turbine?.trim().toUpperCase()).filter((value): value is string => Boolean(value)))].sort()
  if (turbines.length > 1) {
    warnings.push({
      code: 'case-turbine-conflict', severity: 'error',
      sourceIds: [...new Set(markers.filter((marker) => marker.turbine && turbines.includes(marker.turbine.trim().toUpperCase())).map((marker) => marker.source.sourceId))],
      message: `故障标记涉及多个风机（${turbines.join('、')}），不能作为同一次故障合并诊断。请拆分案例，或先核对风机标识。`,
    })
  }
  if (markers.length > 1) {
    const markerTimes = markers.map((marker) => marker.time!.normalizedWallClockMs)
    if (Math.max(...markerTimes) - Math.min(...markerTimes) > 60_000) {
      warnings.push({
        code: 'fault-marker-conflict', severity: 'warning', sourceIds: [...new Set(markers.map((marker) => marker.source.sourceId))],
        message: '不同来源的故障/触发标记相差超过 1 分钟；它们可能不是同一次故障，或设备时钟尚未对齐。',
      })
    }
  }
  return {
    items,
    expandedEvidenceCount: items.length,
    totalEvidenceCount: items.length + compactedMeasurements.reduce((sum, entry) => sum + entry.evidenceCount, 0),
    sources,
    warnings,
    compactedMeasurements,
    excluded: { pitchRowsWithoutAbsoluteTime },
  }
}
