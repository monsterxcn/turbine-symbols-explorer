import type { BachmannNumericFile } from './bachmann'
import type { FastFoolsCachedHistorySeries, FastFoolsHistoryFile, FastFoolsQliFile } from './history'
import type { ObserverFaultRecord } from './observer'

export interface NumericSummary {
  count: number
  finiteCount: number
  minimum?: number
  maximum?: number
  average?: number
  first?: number
  last?: number
  firstFiniteIndex?: number
  lastFiniteIndex?: number
  atIndex?: number
  beforeIndex?: number
  afterIndex?: number
  atValue?: number
  beforeValue?: number
  afterValue?: number
  change?: number
  largestAdjacentChange?: number
  largestAdjacentIndex?: number
}

function finite(value: number): value is number {
  return Number.isFinite(value)
}

/**
 * 只做描述性统计。函数不读取定义中的上下限，也不把突变标记为越限或根因。
 */
export function summarizeNumericValues(values: ArrayLike<number>, atIndex?: number): NumericSummary {
  const count = values.length
  let finiteCount = 0
  let minimum = Number.POSITIVE_INFINITY
  let maximum = Number.NEGATIVE_INFINITY
  let sum = 0
  let first: number | undefined
  let last: number | undefined
  let firstFiniteIndex: number | undefined
  let lastFiniteIndex: number | undefined
  let largestAdjacentChange = Number.NEGATIVE_INFINITY
  let largestAdjacentIndex: number | undefined
  let previous: number | undefined

  for (let index = 0; index < count; index += 1) {
    const value = Number(values[index])
    if (!finite(value)) continue
    finiteCount += 1
    minimum = Math.min(minimum, value)
    maximum = Math.max(maximum, value)
    sum += value
    if (first == null) {
      first = value
      firstFiniteIndex = index
    }
    last = value
    lastFiniteIndex = index
    if (previous != null) {
      const change = Math.abs(value - previous)
      if (change > largestAdjacentChange) {
        largestAdjacentChange = change
        largestAdjacentIndex = index
      }
    }
    previous = value
  }

  const summary: NumericSummary = {
    count,
    finiteCount,
    minimum: finiteCount ? minimum : undefined,
    maximum: finiteCount ? maximum : undefined,
    average: finiteCount ? sum / finiteCount : undefined,
    first,
    last,
    firstFiniteIndex,
    lastFiniteIndex,
    largestAdjacentChange: Number.isFinite(largestAdjacentChange) ? largestAdjacentChange : undefined,
    largestAdjacentIndex,
  }
  if (atIndex != null && count > 0) {
    const at = Math.max(0, Math.min(count - 1, atIndex))
    summary.atIndex = at
    summary.atValue = finite(Number(values[at])) ? Number(values[at]) : undefined
    const before = at - 1
    const after = at + 1
    summary.beforeIndex = before >= 0 ? before : undefined
    summary.afterIndex = after < count ? after : undefined
    summary.beforeValue = before >= 0 && finite(Number(values[before])) ? Number(values[before]) : undefined
    summary.afterValue = after < count && finite(Number(values[after])) ? Number(values[after]) : undefined
  }
  if (summary.first != null && summary.last != null) summary.change = summary.last - summary.first
  return summary
}

export type ObserverSignalGroup = 'voltage' | 'current' | 'dc-bus' | 'speed' | 'status' | 'temperature' | 'other'

export function observerSignalGroup(name: string, hint = ''): ObserverSignalGroup {
  const value = name + ' ' + hint
  if (/(udc|dc.?bus|直流|母线)/i.test(value)) return 'dc-bus'
  if (/(volt|uab|ubc|ucb|电压)/i.test(value)) return 'voltage'
  if (/(curr|ia|ib|ic|电流)/i.test(value)) return 'current'
  if (/(speed|rpm|zhuan|转速)/i.test(value)) return 'speed'
  if (/(status|state|runstatus|flag|状态)/i.test(value)) return 'status'
  if (/(temp|temperature|温度)/i.test(value)) return 'temperature'
  return 'other'
}

export interface ObserverSignalSummary {
  channelIndex: number
  name: string
  label: string
  addressHex: string
  unit?: string
  group: ObserverSignalGroup
  statistics: NumericSummary
}

export function observerSignalSummaries(record: ObserverFaultRecord): ObserverSignalSummary[] {
  return record.channels.map((channel) => {
    const name = channel.definition?.name || channel.addressHex
    const label = channel.definition?.hint || name
    return {
      channelIndex: channel.index,
      name,
      label,
      addressHex: channel.addressHex,
      unit: channel.definition?.unit || undefined,
      group: observerSignalGroup(name, label),
      statistics: summarizeNumericValues(channel.engineering, record.header.triggerSampleIndex),
    }
  })
}

export interface ObserverComparisonChannel {
  address: number
  addressHex: string
  label: string
  unit?: string
  mode: 'engineering' | 'raw'
  definitionVerified: boolean
}

export interface ObserverComparisonValue {
  trigger?: number
  minimum?: number
  maximum?: number
}

export interface ObserverComparisonRecord {
  fileName: string
  turbine?: string
  faultCodeHex: string
  timestamp: string
  samplePeriodMs: number
  values: ObserverComparisonValue[]
}

export interface ObserverComparisonGroup {
  deviceId: string
  side: ObserverFaultRecord['header']['side']
  channels: ObserverComparisonChannel[]
  records: ObserverComparisonRecord[]
}

function definitionIdentity(channel: ObserverFaultRecord['channels'][number]): string | undefined {
  const definition = channel.definition
  if (!definition) return undefined
  return [definition.name, definition.unit || '', definition.type, definition.qbit].join('\u0000')
}

/**
 * 只在同设备 ID、同侧别和相同地址之间比较录波。定义不能逐项证明一致时退回原始值，
 * 不因变量名称相似而把不同版本或不同地址强行对齐。
 */
export function observerBatchComparisons(records: ObserverFaultRecord[]): ObserverComparisonGroup[] {
  const grouped = new Map<string, ObserverFaultRecord[]>()
  for (const record of records) {
    const key = `${record.header.deviceId}\u0000${record.header.side}`
    grouped.set(key, [...(grouped.get(key) ?? []), record])
  }

  const result: ObserverComparisonGroup[] = []
  for (const groupRecords of grouped.values()) {
    if (groupRecords.length < 2) continue
    const commonAddresses = [...new Set(groupRecords[0].channels.map((channel) => channel.address))]
      .filter((address) => groupRecords.every((record) => record.channels.some((channel) => channel.address === address)))
      .sort((left, right) => left - right)
    const channels = commonAddresses.map((address): ObserverComparisonChannel => {
      const matches = groupRecords.map((record) => record.channels.find((channel) => channel.address === address)!)
      const identities = matches.map(definitionIdentity)
      const definitionVerified = identities.every(Boolean) && new Set(identities).size === 1
      const definition = definitionVerified ? matches[0].definition : undefined
      return {
        address,
        addressHex: matches[0].addressHex,
        label: definition?.hint || definition?.name || matches[0].addressHex,
        unit: definition?.unit || undefined,
        mode: definitionVerified ? 'engineering' : 'raw',
        definitionVerified,
      }
    })
    result.push({
      deviceId: groupRecords[0].header.deviceId,
      side: groupRecords[0].header.side,
      channels,
      records: groupRecords.map((record) => ({
        fileName: record.fileName,
        turbine: record.turbine,
        faultCodeHex: record.header.faultCodeHex,
        timestamp: record.header.timestamp,
        samplePeriodMs: record.header.samplePeriodMs,
        values: channels.map((comparison) => {
          const channel = record.channels.find((candidate) => candidate.address === comparison.address)!
          const values = comparison.mode === 'engineering' ? channel.engineering : channel.raw
          const statistics = summarizeNumericValues(values, record.header.triggerSampleIndex)
          return { trigger: statistics.atValue, minimum: statistics.minimum, maximum: statistics.maximum }
        }),
      })),
    })
  }
  return result.sort((left, right) => `${left.side}:${left.deviceId}`.localeCompare(`${right.side}:${right.deviceId}`))
}

export interface PitchComparison {
  family: string
  channels: Array<{ blade: 1 | 2 | 3; name: string; index: number; displayUnit?: string }>
  sampleCount: number
  completeSampleCount: number
  maximumSpread?: number
  maximumSpreadIndex?: number
  valuesAtMaximum?: [number, number, number]
  firstSpread?: number
  lastSpread?: number
}

function bladeSuffix(name: string): { family: string; blade: 1 | 2 | 3 } | undefined {
  const match = name.match(/^(.*?)(?:S|A)([123])$/i)
  if (!match) return undefined
  const blade = Number(match[2])
  if (blade !== 1 && blade !== 2 && blade !== 3) return undefined
  return { family: match[1], blade }
}

/** 三支分组只覆盖用户诊断流程要求的角度、电流、温度与显式跟随/需求量，不把心跳和状态字混入。 */
function isPitchComparableFamily(family: string): boolean {
  return /(position|angle|current|temp|temperature|following|demand|setpoint|目标|角度|电流|温度|跟随)/i.test(family)
}

/**
 * 只比较同一基础名称的三支桨叶。若通道命名不完整，返回空结果而不是猜测 A/B/C 的对应关系。
 */
export function pitchComparisons(file: BachmannNumericFile): PitchComparison[] {
  const groups = new Map<string, Array<{ blade: 1 | 2 | 3; name: string; index: number; displayUnit?: string }>>()
  for (const channel of file.channels) {
    const suffix = bladeSuffix(channel.name)
    if (!suffix) continue
    if (!isPitchComparableFamily(suffix.family)) continue
    const list = groups.get(suffix.family) ?? []
    if (!list.some((item) => item.blade === suffix.blade)) {
      list.push({
        blade: suffix.blade,
        name: channel.name,
        index: channel.index,
        displayUnit: channel.displayUnit || undefined,
      })
    }
    groups.set(suffix.family, list)
  }

  const comparisons: PitchComparison[] = []
  for (const [family, channels] of groups) {
    if (channels.length !== 3) continue
    channels.sort((left, right) => left.blade - right.blade)
    const values = channels.map((channel) => file.records.map((record) => record.values[channel.index]))
    const sampleCount = Math.min(...values.map((series) => series.length))
    let completeSampleCount = 0
    let maximumSpread = Number.NEGATIVE_INFINITY
    let maximumSpreadIndex: number | undefined
    let valuesAtMaximum: [number, number, number] | undefined
    let firstSpread: number | undefined
    let lastSpread: number | undefined
    for (let index = 0; index < sampleCount; index += 1) {
      const sample = values.map((series) => series[index])
      if (!sample.every(finite)) continue
      completeSampleCount += 1
      const spread = Math.max(...sample) - Math.min(...sample)
      if (firstSpread == null) firstSpread = spread
      lastSpread = spread
      if (spread > maximumSpread) {
        maximumSpread = spread
        maximumSpreadIndex = index
        valuesAtMaximum = [sample[0], sample[1], sample[2]]
      }
    }
    comparisons.push({
      family,
      channels,
      sampleCount,
      completeSampleCount,
      maximumSpread: Number.isFinite(maximumSpread) ? maximumSpread : undefined,
      maximumSpreadIndex,
      valuesAtMaximum,
      firstSpread,
      lastSpread,
    })
  }
  return comparisons.sort((left, right) => (right.maximumSpread ?? -1) - (left.maximumSpread ?? -1))
}

export interface HistoryTrendSummary {
  sourceFile: string
  pointName: string
  description?: string
  sampleCount: number
  finiteCount: number
  minimum?: number
  maximum?: number
  average?: number
  first?: number
  last?: number
  change?: number
  firstHalfAverage?: number
  secondHalfAverage?: number
  halfChange?: number
  largestAdjacentChange?: number
  largestAdjacentIndex?: number
  samplePeriodMs?: number
  duplicateTimestampCount: number
  reversedTimestampCount: number
  gapCount: number
  invalidCount: number
  startTime: string
  endTime: string
}

function halfAverage(values: ArrayLike<number>, start: number, end: number): number | undefined {
  let sum = 0
  let count = 0
  for (let index = start; index < end; index += 1) {
    const value = Number(values[index])
    if (!finite(value)) continue
    sum += value
    count += 1
  }
  return count ? sum / count : undefined
}

function historySummary(
  sourceFile: string,
  pointName: string,
  description: string | undefined,
  values: ArrayLike<number>,
  startTime: string,
  endTime: string,
  samplePeriodMs: number | undefined,
  duplicateTimestampCount: number,
  reversedTimestampCount: number,
  gapCount: number,
  invalidCount: number,
): HistoryTrendSummary {
  const statistics = summarizeNumericValues(values)
  const split = Math.floor(values.length / 2)
  const firstHalfAverage = halfAverage(values, 0, split)
  const secondHalfAverage = halfAverage(values, split, values.length)
  return {
    sourceFile,
    pointName,
    description,
    sampleCount: statistics.count,
    finiteCount: statistics.finiteCount,
    minimum: statistics.minimum,
    maximum: statistics.maximum,
    average: statistics.average,
    first: statistics.first,
    last: statistics.last,
    change: statistics.change,
    firstHalfAverage,
    secondHalfAverage,
    halfChange: firstHalfAverage != null && secondHalfAverage != null ? secondHalfAverage - firstHalfAverage : undefined,
    largestAdjacentChange: statistics.largestAdjacentChange,
    largestAdjacentIndex: statistics.largestAdjacentIndex,
    samplePeriodMs,
    duplicateTimestampCount,
    reversedTimestampCount,
    gapCount,
    invalidCount,
    startTime,
    endTime,
  }
}

export function historyTrendSummaries(files: FastFoolsHistoryFile[]): HistoryTrendSummary[] {
  return files.flatMap((file) => file.signals.map((signal) => historySummary(
    file.relativePath,
    signal.pointName,
    signal.description,
    signal.values,
    file.startTime.original,
    file.endTime.original,
    file.samplePeriodMs,
    file.duplicateTimestampCount,
    file.reversedTimestampCount,
    file.gapCount,
    signal.missingCount + signal.invalidCount,
  )))
}

export function qliTrendSummaries(files: FastFoolsQliFile[]): HistoryTrendSummary[] {
  return files.flatMap((file) => file.historySeries.map((series: FastFoolsCachedHistorySeries) => historySummary(
    file.relativePath,
    series.pointName,
    undefined,
    series.values,
    series.startTime.original,
    series.endTime.original,
    series.samplePeriodMs,
    series.duplicateTimestampCount,
    series.reversedTimestampCount,
    series.gapCount,
    series.invalidValueCount,
  )))
}

export interface HistorySourceSummary {
  sourceFile: string
  seriesCount: number
  sampleCount: number
  startTime?: string
  endTime?: string
  pointNames: string[]
  duplicateTimestampCount: number
  reversedTimestampCount: number
  gapCount: number
}

export function historySourceSummaries(summaries: HistoryTrendSummary[]): HistorySourceSummary[] {
  const grouped = new Map<string, HistoryTrendSummary[]>()
  for (const summary of summaries) {
    const list = grouped.get(summary.sourceFile) ?? []
    list.push(summary)
    grouped.set(summary.sourceFile, list)
  }
  return [...grouped].map(([sourceFile, items]) => ({
    sourceFile,
    seriesCount: items.length,
    sampleCount: items.reduce((sum, item) => sum + item.sampleCount, 0),
    startTime: items.map((item) => item.startTime).sort()[0],
    endTime: items.map((item) => item.endTime).sort().at(-1),
    pointNames: items.map((item) => item.pointName),
    // CSV 的时间列被各点位共享。按点位相加会把同一时间异常重复报 N 次；
    // 此处保留来源内任一序列观察到的最大次数，逐点数量仍在各趋势摘要中。
    duplicateTimestampCount: Math.max(...items.map((item) => item.duplicateTimestampCount)),
    reversedTimestampCount: Math.max(...items.map((item) => item.reversedTimestampCount)),
    gapCount: Math.max(...items.map((item) => item.gapCount)),
  }))
}
