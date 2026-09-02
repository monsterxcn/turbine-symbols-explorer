import type { CaseReadiness, DiagnosticSource, AcquisitionRequest } from './types'
import type { UnifiedTimeline, TimelineEvidence } from './timeline'
import type { BachmannNumericFile } from './bachmann'
import {
  buildFastFoolsPointAvailabilityCatalog,
  type FastFoolsHistoryFile,
  type FastFoolsPointAvailabilityCatalog,
  type FastFoolsPointAvailabilityEntry,
  type FastFoolsQliFile,
} from './history'
import type { ObserverFaultRecord } from './observer'
import { lookupObserverFaultCodeForProfile } from './faultCodeCatalog'
import { knowledgeCitation, searchKnowledge, type KnowledgeChunk, type KnowledgeIndex } from '../lib/knowledge'
import {
  historySourceSummaries,
  historyTrendSummaries,
  observerSignalSummaries,
  pitchComparisons,
  qliTrendSummaries,
  type HistoryTrendSummary,
} from './analysis'
import { applyCaseIntegrityWarnings } from './completeness'

export interface DiagnosticReportEvidence {
  source: string
  locator: string
  time?: string
  fact: string
  factKind: TimelineEvidence['factKind']
}

export interface DiagnosticReportFinding {
  id: string
  title: string
  conclusion: string
  confidence: 'low' | 'medium' | 'high'
  evidence: DiagnosticReportEvidence[]
  /** 证据因大案例紧凑展示时保留完整计数；未提供表示 evidence 已完整列出。 */
  evidenceTotalCount?: number
  caveats: string[]
  actions: string[]
}

export interface DiagnosticReport {
  generatedAt: string
  headline: string
  confidence: CaseReadiness['confidence']
  confidenceReason: string
  findings: DiagnosticReportFinding[]
  requests: AcquisitionRequest[]
  sourceCount: number
  totalEvidenceCount: number
  boundaries: string[]
  /** 机器可读的 FastFools 本机点位能力目录；仅在本案例导入历史 CSV 或 QLI 时提供。 */
  fastFoolsPointAvailability?: FastFoolsPointAvailabilityCatalog
}

export interface DiagnosticReportAnalysis {
  observer?: ObserverFaultRecord[]
  pitch?: BachmannNumericFile[]
  history?: FastFoolsHistoryFile[]
  qli?: FastFoolsQliFile[]
  /** 仅用于当前案例的可审计资料参考，不会把资料命中变成测量事实。 */
  knowledge?: KnowledgeIndex | null
}

/** 仅描述本地打印所需的最小窗口能力，方便在非浏览器环境中验证失败路径。 */
export interface PrintableReportWindow {
  opener: unknown
  document: {
    write(contents: string): void
    close(): void
  }
  addEventListener(type: 'load', listener: () => void, options?: AddEventListenerOptions): void
  focus(): void
  print(): void
}

export type PrintableReportWindowFactory = () => PrintableReportWindow | null
export type PrintableReportOpenResult = 'opened' | 'blocked' | 'failed'

function sourceLabel(item: TimelineEvidence): string {
  return item.source.fileName || item.source.sourceId
}

function evidence(item: TimelineEvidence, fact: string): DiagnosticReportEvidence {
  return {
    source: sourceLabel(item),
    locator: item.source.locator || '原文件位置未提供',
    time: item.time?.original,
    fact,
    factKind: item.factKind,
  }
}

/**
 * 冲突案例可能包含数百个来源。按类型轮询并交替取首尾，既保留类型覆盖和时间跨度线索，
 * 又避免报告、打印文档和 AI 摘要重复展开全部路径。
 */
function representativeSources<T extends { kind: string }>(sources: T[], limit = 16): T[] {
  if (sources.length <= limit) return sources
  const groups = new Map<string, T[]>()
  for (const source of sources) groups.set(source.kind, [...(groups.get(source.kind) ?? []), source])
  const queues = [...groups.values()].map((group) => {
    const queue: T[] = []
    let start = 0
    let end = group.length - 1
    while (start <= end) {
      queue.push(group[start])
      if (end !== start) queue.push(group[end])
      start += 1
      end -= 1
    }
    return queue
  })
  const selected: T[] = []
  while (selected.length < limit && queues.some((queue) => queue.length)) {
    for (const queue of queues) {
      const source = queue.shift()
      if (source) selected.push(source)
      if (selected.length >= limit) break
    }
  }
  return selected
}

function sourceEvidence(
  source: string,
  locator: string,
  fact: string,
  factKind: DiagnosticReportEvidence['factKind'] = 'measurement',
  time?: string,
): DiagnosticReportEvidence {
  return { source, locator, fact, factKind, time }
}

function formatNumber(value: number | undefined, digits = 3): string {
  if (value == null || !Number.isFinite(value)) return '未提供'
  return value.toFixed(digits).replace(/\.?0+$/, '')
}

function observerSummaryFinding(
  records: ObserverFaultRecord[],
  timeline: UnifiedTimeline,
): DiagnosticReportFinding | undefined {
  if (!records.length) return undefined
  const summaries = records.flatMap((record) => observerSignalSummaries(record).map((summary) => ({ record, summary })))
  const grouped = new Map<string, Array<{ record: ObserverFaultRecord; summary: (typeof summaries)[number]['summary'] }>>()
  for (const item of summaries) {
    const list = grouped.get(item.summary.group) ?? []
    list.push(item)
    grouped.set(item.summary.group, list)
  }
  const relevant = [...grouped.entries()]
    .filter(([group]) => group !== 'other')
    .flatMap(([, items]) => items.slice(0, 2))
  if (!relevant.length) return undefined
  const reportEvidence: DiagnosticReportEvidence[] = []
  for (const { record, summary } of relevant.slice(0, 8)) {
    const stats = summary.statistics
    const sourceName = record.fileName
    const matching = timeline.items.find((item) =>
      item.sourceKind === 'observer-fault' && item.source.fileName === sourceName &&
      item.category === 'measurement' && item.signal === summary.name,
    )
    const locator = matching?.source.locator || ('通道 ' + summary.addressHex + '（' + summary.name + '）')
    reportEvidence.push(sourceEvidence(
      sourceName,
      locator,
      summary.label + '：最小 ' + formatNumber(stats.minimum) + '，最大 ' + formatNumber(stats.maximum) +
        '，平均 ' + formatNumber(stats.average) + '，触发点 ' + formatNumber(stats.atValue) +
        '；样本数 ' + stats.finiteCount + '/' + stats.count,
    ))
  }
  const definitionMissing = records.some((record) => record.qualities.some((quality) =>
    quality.code === 'definition-missing' || quality.code === 'definition-mismatch',
  ))
  const partiallyMapped = records.filter((record) => record.channels.some((channel) => !channel.definition))
  const unmappedChannelCount = partiallyMapped.reduce(
    (count, record) => count + record.channels.filter((channel) => !channel.definition).length,
    0,
  )
  return {
    id: 'observer-signal-summary',
    title: 'Observer 关键物理量统计',
    conclusion: '已对 ' + records.length + ' 份录波的电压、电流、直流母线、转速和状态相关通道生成描述性统计；结果只反映录波样本的值域和触发点附近变化，不直接证明越限或故障根因。',
    confidence: definitionMissing ? 'low' : 'medium',
    evidence: reportEvidence,
    caveats: [
      ...(definitionMissing ? ['至少一个录波缺少严格匹配的 .dev；对应录波只能按原始地址和值理解。'] : []),
      ...(partiallyMapped.length ? [`${partiallyMapped.length} 份录波已匹配设备 ID 的 .dev，但仍有 ${unmappedChannelCount} 个地址未映射；只有这些通道保留原始地址和值。`] : []),
      '统计没有使用未验证的厂家阈值，也没有把最大相邻变化解释为电气故障。',
      '样本时间由录波文件头和采样分频推导；跨设备时钟差异仍需在统一时间线核对。',
    ],
    actions: [
      '在波形页面选择同一类通道，核对触发点前后原始值、工程值、单位和通道定义。',
      '若需要区分毫秒级瞬态，补取带明确触发条件的小手纹录数。',
    ],
  }
}

function observerFaultCodeFinding(records: ObserverFaultRecord[]): DiagnosticReportFinding | undefined {
  if (!records.length) return undefined
  const distinct = new Map<string, ObserverFaultRecord>()
  for (const record of records) {
    distinct.set(`${record.header.side}:${record.header.faultCode}`, record)
  }
  const entries = [...distinct.values()].map((record) => ({
    record,
    catalog: lookupObserverFaultCodeForProfile(record.header.faultCode, record.header.side, record.observerProfileId),
  }))
  const covered = entries.filter((entry) => entry.catalog)
  const uncovered = entries.filter((entry) => !entry.catalog)
  return {
    id: 'observer-fault-code-reference',
    title: '变流器故障码手册释义',
    conclusion: covered.length
      ? `已按当前 Observer/设备档案为 ${covered.length} 个录波故障码匹配对应版本手册；${uncovered.length ? `${uncovered.length} 个代码未被当前目录覆盖，未生成替代解释。` : '以下内容是手册释义和排查入口，不是当前故障根因结论。'}`
      : `当前录波的 ${uncovered.length} 个故障码未被本地目录覆盖；未生成通用或猜测性的排查建议。`,
    confidence: 'low',
    evidence: entries.map(({ record, catalog }) => catalog
      ? sourceEvidence(
        record.fileName,
        `文件头故障码 ${record.header.faultCodeHex}；手册：${catalog.locator}`,
        `${record.header.side === 'grid' ? '网侧' : '机侧'} ${record.header.faultCodeHex}（十进制 ${catalog.decimal}）：${catalog.name}。适用档案：${record.observerProfileName || '未选择'}；手册排查：${catalog.troubleshooting}。出处：${catalog.source}，${catalog.locator}。`,
        'maintenance-source',
        record.header.timestamp,
      )
      : sourceEvidence(
        record.fileName,
        `文件头故障码 ${record.header.faultCodeHex}`,
        `${record.header.side === 'grid' ? '网侧' : '机侧'} ${record.header.faultCodeHex}（十进制 ${record.header.faultCode}）未被当前本地故障码目录覆盖。`,
        'source-metadata',
        record.header.timestamp,
      )),
    caveats: [
      '故障码表示变流器记录到的保护或状态，不单独证明首发故障、故障部位或器件损坏。',
      ...(covered.length ? ['引用前必须核对当前风机的变流器型号、软件版本和现场配置是否适用当前档案手册版本。'] : []),
      ...(uncovered.length ? ['未覆盖代码应回看与当前设备版本对应的厂家故障手册或 Observer 软件资料，不能按相近代码替代。'] : []),
    ],
    actions: [
      ...(covered.slice(0, 4).map(({ catalog }) => `按 ${catalog!.source} ${catalog!.locator} 的“${catalog!.name}”条目，结合本次录波和现场状态逐项核对：${catalog!.troubleshooting}`)),
      ...(uncovered.length ? ['补充与当前设备 ID、软件大版本相符的故障码手册或现场导出的完整故障信息。'] : []),
    ],
  }
}

function pitchFinding(
  files: BachmannNumericFile[],
): DiagnosticReportFinding | undefined {
  const comparisons = files.flatMap((file) => pitchComparisons(file).map((comparison) => ({ file, comparison })))
  if (!comparisons.length) return undefined
  const evidenceItems: DiagnosticReportEvidence[] = []
  for (const { file, comparison } of comparisons.slice(0, 6)) {
    const names = comparison.channels.map((channel) => channel.name).join('、')
    const unit = comparison.channels.find((channel) => channel.displayUnit)?.displayUnit
    const max = formatNumber(comparison.maximumSpread)
    const first = formatNumber(comparison.firstSpread)
    const last = formatNumber(comparison.lastSpread)
    evidenceItems.push(sourceEvidence(
      file.sourceFile,
      comparison.maximumSpreadIndex == null
        ? '通道定义：' + names
        : '第 ' + (comparison.maximumSpreadIndex + 1) + ' 行，通道：' + names,
      comparison.family + ' 三支比较：完整样本 ' + comparison.completeSampleCount + '/' + comparison.sampleCount +
        '，首个离散度 ' + first + '，末个离散度 ' + last + '，最大离散度 ' + max +
        (unit ? '（symbols 显示单位 ' + unit + '，未额外换算）' : ''),
    ))
  }
  const hasUnplacedTime = files.some((file) => file.qualities.some((quality) => quality.code === 'invalid-timestamp'))
  return {
    id: 'pitch-three-blade-comparison',
    title: '变桨三支对比摘要',
    conclusion: '已对可按名称严格配对的三支桨叶通道计算逐行离散度；这只能说明三支记录在样本中的差异，不能单凭差异判定跟随故障、机械卡滞或传感器故障。',
    confidence: hasUnplacedTime ? 'low' : 'medium',
    evidence: evidenceItems,
    caveats: [
      ...(hasUnplacedTime ? ['至少一个 Pitch 文件的原始时间不能证明行间时刻；比较保留原始行号，不参与跨来源因果排序。'] : []),
      '通道配对只采用名称末尾的 S1/S2/S3 或 A1/A2/A3；未能严格配对的通道不会被猜测合并。',
      '离散度不是厂家报警阈值；需要结合 Alarm、状态机和有出处的检修资料解释。',
    ],
    actions: [
      '按最大离散度所在原始行检查三支桨叶角度、电流、温度和状态字的对应记录。',
      '若要判断实际跟随误差，补充包含需求值、反馈值和完整三支通道的 Pitch 记录及匹配 symbols。',
    ],
  }
}

function trendFact(summary: HistoryTrendSummary): string {
  return summary.pointName + '：' + summary.startTime + ' → ' + summary.endTime +
    '，有效 ' + summary.finiteCount + '/' + summary.sampleCount +
    '，最小 ' + formatNumber(summary.minimum) + '，最大 ' + formatNumber(summary.maximum) +
    '，前后半段均值变化 ' + formatNumber(summary.halfChange) +
    '，首末变化 ' + formatNumber(summary.change) +
    (summary.samplePeriodMs == null ? '，采样间隔未验证' : '，主要间隔 ' + formatNumber(summary.samplePeriodMs / 1000) + ' 秒')
}

function historyFinding(
  historyFiles: FastFoolsHistoryFile[],
  qliFiles: FastFoolsQliFile[],
): DiagnosticReportFinding | undefined {
  const summaries = [...historyTrendSummaries(historyFiles), ...qliTrendSummaries(qliFiles)]
  if (!summaries.length) return undefined
  const ranked = [...summaries].sort((left, right) =>
    Math.abs(right.halfChange ?? 0) - Math.abs(left.halfChange ?? 0) ||
    Math.abs(right.largestAdjacentChange ?? 0) - Math.abs(left.largestAdjacentChange ?? 0),
  )
  const selected = ranked.slice(0, 6)
  const sources = historySourceSummaries(summaries)
  return {
    id: 'long-trend-summary',
    title: 'FastFools 长趋势变化摘要',
    conclusion: '已对 ' + sources.length + ' 个历史来源、' + summaries.length +
      ' 个点位生成前后半段均值、首末变化和最大相邻变化摘要；这些是描述性趋势线索，不包含厂家阈值，也不能单独证明持续异常或故障原因。',
    confidence: 'low',
    evidence: selected.map((summary) => sourceEvidence(
      summary.sourceFile,
      '点位 ' + summary.pointName,
      trendFact(summary),
    )),
    caveats: [
      ...sources.filter((source) => source.reversedTimestampCount || source.gapCount || source.duplicateTimestampCount).slice(0, 4).map((source) =>
        source.sourceFile + ' 存在重复、倒序或间隔异常（重复 ' + source.duplicateTimestampCount + '，倒序 ' +
          source.reversedTimestampCount + '，间隔 ' + source.gapCount + '）；趋势不能按理想采样连续解释。'),
      '点位定义或缓存存在不等于该时间段实际有值；未知单位、缩放和阈值不会由报告补出。',
      qliFiles.length ? 'QLI 只证明本地缓存保存过这些历史值，不能证明当前风机仍可导出同一点位。' : '',
    ].filter(Boolean),
    actions: [
      '优先检查变桨温度，以及故障相关电压、电流、压力在故障前数小时至 24 小时的趋势。',
      '若需要确认重复故障频次，补充带故障事件或报警记录的主控/SCADA 数据；历史趋势本身不能计数根因故障。',
    ],
  }
}

const FASTFOOLS_AVAILABILITY_LABEL: Record<FastFoolsPointAvailabilityEntry['availability'], string> = {
  'actual-export': '本机实际 CSV 导出',
  'cached-values': 'QLI 缓存有值',
  'historized-point': '数据清单历史点',
  'definition-only': '仅全局点定义',
}

/**
 * FastFools 目录是来源元数据：它只记录当前导入文件实际证明了什么，不能上升为
 * 当前服务权限、点位单位或故障因果。每条报告证据都保留 CSV 列或 QLI 行/分组定位。
 */
function fastFoolsPointAvailabilityFinding(
  catalog: FastFoolsPointAvailabilityCatalog,
): DiagnosticReportFinding | undefined {
  if (!catalog.entries.length) return undefined
  const counts = {
    'actual-export': 0,
    'cached-values': 0,
    'historized-point': 0,
    'definition-only': 0,
  } satisfies Record<FastFoolsPointAvailabilityEntry['availability'], number>
  for (const entry of catalog.entries) counts[entry.availability] += 1

  const reportEvidence: DiagnosticReportEvidence[] = []
  const add = (source: string, locator: string, fact: string) => {
    reportEvidence.push(sourceEvidence(source, locator, fact, 'source-metadata'))
  }
  for (const entry of catalog.entries) {
    const label = FASTFOOLS_AVAILABILITY_LABEL[entry.availability]
    if (entry.availability === 'actual-export') {
      for (const exported of entry.exports.slice(0, 2)) {
        add(exported.relativePath, `第 ${exported.sourceColumn} 列`, `${entry.pointName}：${label}，${exported.valueCount.toLocaleString()} 个时间点；${exported.startTime.original} → ${exported.endTime.original}。`)
      }
    } else if (entry.availability === 'cached-values') {
      for (const cached of entry.cachedValues.slice(0, 2)) {
        add(cached.relativePath, cached.group, `${entry.pointName}：${label}，${cached.valueCount.toLocaleString()} 个缓存值；${cached.startTime.original} → ${cached.endTime.original}。`)
      }
    } else if (entry.availability === 'historized-point') {
      for (const listing of entry.historicalListings.slice(0, 2)) {
        add(listing.relativePath, listing.sourceRow == null ? listing.group : `第 ${listing.sourceRow} 行`, `${entry.pointName}：${label}，历史分组 ${listing.group}。`)
      }
    } else {
      for (const definition of entry.definitions.slice(0, 2)) {
        add(definition.relativePath, definition.sourceRow == null ? 'QLI 点定义记录' : `第 ${definition.sourceRow} 行`, `${entry.pointName}：${label}${entry.descriptions[0] ? `（${entry.descriptions[0]}）` : ''}。`)
      }
    }
    if (reportEvidence.length >= 24) break
  }
  return {
    id: 'fastfools-point-availability',
    title: 'FastFools 点位能力目录',
    conclusion: `本机文件目录包含 ${counts['actual-export']} 个本机实际 CSV 导出点、${counts['cached-values']} 个 QLI 缓存有值点、${counts['historized-point']} 个数据清单历史点和 ${counts['definition-only']} 个仅全局点定义。能力等级只描述当前导入文件能证明的内容，不代表当前服务、风机或账号仍可导出。`,
    confidence: 'low',
    evidence: reportEvidence,
    caveats: [
      '点定义存在不等于当前时间段有历史值；QLI 缓存有值只证明本机曾保存过返回值。',
      '目录不代表当前 FastFools 服务、风机或账号仍可导出这些点位；未知单位、缩放和权限不会由报告补出。',
      ...(reportEvidence.length < catalog.entries.length ? [`目录共有 ${catalog.entries.length} 个点位，报告只展开前 ${reportEvidence.length} 条来源证据；完整目录仍可在 FastFools 面板和 JSON 中查看。`] : []),
    ],
    actions: [
      '导出历史趋势前先在目录中确认点位能力等级、风机归属、历史分组和来源文件，再核对 CSV 的实际列与时间范围。',
      '对仅定义点或仅历史清单点，先用 FastFools 在目标风机和目标时间范围试导出，不能仅凭 QLI 记录安排诊断结论。',
    ],
  }
}

function alarmStateFinding(
  alarms: TimelineEvidence[],
  states: TimelineEvidence[],
): DiagnosticReportFinding | undefined {
  if (!alarms.length || !states.length) return undefined
  const orderedAlarms = sorted(alarms)
  const orderedStates = sorted(states)
  const first = orderedAlarms[0]
  if (!first?.time) return undefined
  const before = orderedStates.filter((state) => state.time!.normalizedWallClockMs <= first.time!.normalizedWallClockMs).at(-1)
  const after = orderedStates.find((state) => state.time!.normalizedWallClockMs >= first.time!.normalizedWallClockMs)
  const related = [before, after].filter((item): item is TimelineEvidence => Boolean(item))
  if (!related.length) return undefined
  return {
    id: 'alarm-state-relation',
    title: 'Alarm 与 State 的时间关系',
    conclusion: '首个可排序的主控报警附近找到 ' + related.length +
      ' 条状态记录；它们只说明记录时间关系，不证明状态转移触发了报警，也不替代报警条件和信号溯源核对。',
    confidence: first.coincidentCount > 1 ? 'low' : 'medium',
    evidence: [
      evidence(first, '首个可排序的主控报警候选'),
      ...related.map((state) => evidence(
        state,
        '相对报警' + signedDelta(state.time!.normalizedWallClockMs - first.time!.normalizedWallClockMs) + '：' + state.label,
      )),
    ],
    caveats: [
      ...(first.coincidentCount > 1 ? ['报警时刻存在同刻记录，不能据此给同刻事件排序。'] : []),
      '若日志存在环形缓冲、时间回退或设备时钟偏差，记录顺序不能直接还原控制器内部执行顺序。',
    ],
    actions: [
      '查看报警对应的 AlarmCondition、状态转换条件和上游变量，确认是状态先变还是报警先被记录。',
      '将该关系与 Pitch、Observer 触发点和 SCADA 故障标记放在同一调整时间窗口复核。',
    ],
  }
}

function clockFinding(timeline: UnifiedTimeline): DiagnosticReportFinding | undefined {
  const relevant = timeline.warnings.filter((warning) =>
    warning.code === 'clock-adjusted' || warning.code === 'minute-precision' ||
    warning.code === 'unsafe-order' || warning.code === 'fault-marker-conflict',
  )
  const adjusted = timeline.sources.filter((source) => source.clockOffsetMs !== 0)
  if (!relevant.length && !adjusted.length) return undefined
  const evidenceItems = adjusted.slice(0, 8).map((source) => sourceEvidence(
    source.name,
    '来源摘要',
    '已应用时钟偏移 ' + (source.clockOffsetMs > 0 ? '+' : '') + source.clockOffsetMs + ' ms；原始时间未修改。',
  ))
  return {
    id: 'clock-quality-and-conflicts',
    title: '设备时钟与时间质量',
    conclusion: '时间线包含 ' + relevant.length + ' 项时间质量/冲突提示；调整后时间仅用于对齐和排序，不能把校时结果解释为设备实际同步或因果证明。',
    confidence: 'low',
    evidence: evidenceItems,
    caveats: relevant.map((warning) => warning.message),
    actions: [
      '用同一可验证事件（例如主控报警、SCADA 故障时刻或录波触发点）核对各设备时钟，并记录校正依据。',
      '在存在分钟级精度、时间回退或故障标记冲突时，禁止进行毫秒级先后判断；保留原始文件分别复核。',
    ],
  }
}

function sorted(items: TimelineEvidence[]): TimelineEvidence[] {
  return items.filter((item) => item.automaticOrderEligible && item.time)
    .sort((left, right) => (left.time!.normalizedWallClockMs - right.time!.normalizedWallClockMs) || left.sourceSequence - right.sourceSequence)
}

function signedDelta(milliseconds: number): string {
  if (milliseconds === 0) return '同一调整后时刻'
  const absolute = Math.abs(milliseconds)
  const value = absolute >= 1_000 ? `${(absolute / 1_000).toFixed(3)} 秒` : `${absolute.toFixed(3)} 毫秒`
  return `${milliseconds > 0 ? '晚' : '早'} ${value}`
}

function temporalRelationFinding(
  alarms: TimelineEvidence[],
  scadaEvents: TimelineEvidence[],
  observerTriggers: TimelineEvidence[],
  states: TimelineEvidence[],
  timeline: UnifiedTimeline,
): DiagnosticReportFinding | undefined {
  const anchor = alarms[0] ?? observerTriggers[0] ?? scadaEvents[0]
  if (!anchor?.time) return undefined
  const candidates = [...alarms, ...scadaEvents, ...observerTriggers, ...states]
    .filter((item) => item.id !== anchor.id && item.time && item.sourceKind !== anchor.sourceKind)
    .map((item) => ({ item, delta: item.time!.normalizedWallClockMs - anchor.time!.normalizedWallClockMs }))
    .filter(({ delta }) => Math.abs(delta) <= 60_000)
    .sort((left, right) => Math.abs(left.delta) - Math.abs(right.delta))
  const nearestByKind = new Map<TimelineEvidence['sourceKind'], { item: TimelineEvidence; delta: number }>()
  for (const candidate of candidates) {
    if (!nearestByKind.has(candidate.item.sourceKind)) nearestByKind.set(candidate.item.sourceKind, candidate)
  }
  const relations = [...nearestByKind.values()].slice(0, 5)
  if (!relations.length) return undefined
  const relatedItems = [anchor, ...relations.map(({ item }) => item)]
  const precisionLimited = relatedItems.some((item) => (item.time?.precisionMs ?? 1_000) > 1_000)
  const clockAdjusted = relatedItems.some((item) => Boolean(item.time?.clockOffsetMs))
  return {
    id: 'cross-source-temporal-relation',
    title: '跨来源时间关系',
    conclusion: `以“${anchor.label}”为时间锚点，60 秒内找到 ${relations.length} 类其他来源的接近记录；这些关系只证明调整后时间接近，不证明触发方向或根因。`,
    confidence: precisionLimited || clockAdjusted ? 'low' : 'medium',
    evidence: [
      evidence(anchor, '时间锚点'),
      ...relations.map(({ item, delta }) => evidence(item, `相对锚点${signedDelta(delta)}：${item.label}`)),
    ],
    caveats: [
      '跨设备时钟可能不同步；即使记录同刻，也不能用显示顺序代替因果分析。',
      ...(precisionLimited ? ['至少一个来源的绝对时间精度低于秒级，接近关系不能用于更细粒度排序。'] : []),
      ...(clockAdjusted ? ['至少一个来源使用了人工时钟偏移；关系基于调整后时间，原始时间仍保留在证据引用中。'] : []),
      ...timeline.warnings.filter((warning) => warning.code === 'fault-marker-conflict' || warning.code === 'unsafe-order').map((warning) => warning.message),
    ],
    actions: ['结合报警触发条件、状态转移和触发点前后的物理量，逐项验证时间接近是否有真实信号链支持。'],
  }
}

interface MaintenanceHit {
  chunk: KnowledgeChunk
  score: number
  query: string
}

function compactSearchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[\s\u3000]+/gu, '')
}

/**
 * 只从当前案例已有的故障码、报警标识和信号名构造检索锚点。
 * 通用词（例如“故障”“变频器”）不足以把资料提升为案例证据，避免无关文档被误引用。
 */
function maintenanceQueries(timeline: UnifiedTimeline, sources: DiagnosticSource[]): string[] {
  const values = [
    ...sources.flatMap((source) => source.faultCode == null
      ? []
      : [`0x${source.faultCode.toString(16).padStart(4, '0')}`, String(source.faultCode)]),
    ...timeline.items
      .filter((item) => item.category !== 'measurement')
      .flatMap((item) => [item.label, item.signal || '']),
    ...timeline.items
      .filter((item) => item.category === 'measurement' && item.signal)
      .map((item) => item.signal || ''),
  ]
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length >= 3))].slice(0, 24)
}

function queryAnchors(query: string): string[] {
  const compact = compactSearchText(query)
  const anchors = [
    ...(compact.match(/[a-z][a-z0-9_]{3,}/g) ?? []),
    ...(compact.match(/(?:0x)?[0-9a-f]{3,}/g) ?? []),
    ...(query.match(/[\u3400-\u9fff]{4,}/gu) ?? []).map(compactSearchText),
  ]
  return [...new Set(anchors)].filter((anchor) => anchor.length >= 4)
}

function isAnchoredMaintenanceHit(hit: { chunk: KnowledgeChunk; score: number }, query: string): boolean {
  if (hit.score < 2) return false
  const haystack = compactSearchText(`${hit.chunk.relativePath} ${hit.chunk.name} ${hit.chunk.category} ${hit.chunk.text}`)
  const anchors = queryAnchors(query)
  // “Observer/故障/报警”等通用词只能帮助召回，不能单独把文档提升为案例证据。
  const specific = anchors.filter((anchor) =>
    /^(?:0x)?[0-9a-f]{3,}$/i.test(anchor) || anchor.includes('_') || /[\u3400-\u9fff]/u.test(anchor),
  )
  return (specific.length ? specific : anchors).some((anchor) => haystack.includes(anchor))
}

function maintenanceHits(index: KnowledgeIndex, timeline: UnifiedTimeline, sources: DiagnosticSource[]): MaintenanceHit[] {
  const hits: MaintenanceHit[] = []
  for (const query of maintenanceQueries(timeline, sources)) {
    for (const hit of searchKnowledge(index, query, 4)) {
      if (!isAnchoredMaintenanceHit(hit, query)) continue
      if (hits.some((item) => item.chunk.id === hit.chunk.id)) continue
      hits.push({ ...hit, query })
    }
  }
  return hits
    .sort((left, right) => right.score - left.score || left.chunk.relativePath.localeCompare(right.chunk.relativePath) || (left.chunk.offset ?? 0) - (right.chunk.offset ?? 0))
    .slice(0, 8)
}

function maintenanceCaveats(index: KnowledgeIndex, hits: MaintenanceHit[]): string[] {
  const caveats: string[] = []
  if (!index.complete) {
    caveats.push(`本地检修资料只加载了 ${index.loadedChunkCount.toLocaleString()} / ${(index.manifest.chunkCount ?? index.loadedChunkCount).toLocaleString()} 个切块；命中不能代表完整资料覆盖。`)
  }
  const files = new Map((index.manifest.files ?? []).map((file) => [file.relativePath, file]))
  const partial = hits
    .map((hit) => files.get(hit.chunk.relativePath))
    .filter((file): file is NonNullable<typeof file> => Boolean(file && ['partial-extraction', 'partial-ocr'].includes(file.extraction ?? '')))
  if (partial.length) caveats.push(`命中文件存在部分提取：${[...new Set(partial.map((file) => file.relativePath))].slice(0, 4).join('、')}；需回看原文件确认上下文。`)
  const duplicates = hits
    .map((hit) => files.get(hit.chunk.relativePath))
    .filter((file): file is NonNullable<typeof file> => Boolean(file?.duplicateGroup || file?.duplicateOf))
  if (duplicates.length) caveats.push(`命中包含完整内容重复副本：${[...new Set(duplicates.map((file) => file.relativePath))].slice(0, 4).join('、')}；引用仍指向当前路径，不能由重复关系推定资料版本或现场适用性。`)
  const unreviewedOcr = hits.filter((hit) => hit.chunk.contentSource === 'ocr' && !hit.chunk.ocr?.reviewed)
  if (unreviewedOcr.length) caveats.push('命中包含未人工校对的 OCR 文本；型号、数值、单位、阈值和接线关系不能直接作为资料事实，必须回看原页。')
  const paths = new Set(hits.map((hit) => hit.chunk.relativePath))
  const relations = [
    ...(index.manifest.nearDuplicateCandidates ?? []).map((candidate) => ({ leftPath: candidate.leftPath, rightPath: candidate.rightPath, label: '近似文本候选' })),
    ...(index.manifest.versionReviewCandidates ?? []).map((candidate) => ({ leftPath: candidate.leftPath, rightPath: candidate.rightPath, label: candidate.kind === 'version-conflict-candidate' ? '同版内容冲突候选' : '版本差异候选' })),
  ].filter((candidate) => paths.has(candidate.leftPath) || paths.has(candidate.rightPath))
  if (relations.length) caveats.push(`命中文件存在待人工核实的${relations[0].label}；不能自动视为同版、等价或适用于当前机型。`)
  return caveats
}

function maintenanceExcerpt(text: string): string {
  const normalized = text.replace(/\s+/gu, ' ').trim()
  return normalized.length > 420 ? `${normalized.slice(0, 420)}…` : normalized
}

function maintenanceFinding(
  index: KnowledgeIndex | null | undefined,
  timeline: UnifiedTimeline,
  sources: DiagnosticSource[],
): DiagnosticReportFinding {
  if (!index) {
    return {
      id: 'maintenance-source-reference',
      title: '本地检修资料参考',
      conclusion: '本轮未加载本地检修资料知识包；资料未参与当前案例判断，不能把通用经验写成厂家资料事实。',
      confidence: 'low',
      evidence: [],
      caveats: ['当前报告没有可引用的检修资料；“资料未加载”不等于资料中不存在相关说明。'],
      actions: ['在“关于”页加载由完整检修资料生成的 manifest.json 和对应正文分片，再重新生成报告。'],
    }
  }
  const hits = maintenanceHits(index, timeline, sources)
  if (!hits.length) {
    return {
      id: 'maintenance-source-reference',
      title: '本地检修资料参考',
      conclusion: '本地检修资料知识包已加载，但没有检索到与当前案例故障码、报警标识或信号名明确相符的片段；资料未覆盖当前可识别线索。',
      confidence: 'low',
      evidence: [],
      caveats: [
        ...(index.complete ? [] : [`当前只加载了 ${index.loadedChunkCount.toLocaleString()} / ${(index.manifest.chunkCount ?? index.loadedChunkCount).toLocaleString()} 个切块，未命中不能代表完整资料未覆盖。`]),
        '未生成任何假引用，也没有用相似词条替代当前案例的精确资料。',
      ],
      actions: ['确认资料包包含当前机型、程序版本和故障码相关文件；必要时补充原文件并用精确页码/段落复核。'],
    }
  }
  return {
    id: 'maintenance-source-reference',
    title: '本地检修资料参考',
    conclusion: `检索到 ${hits.length} 条与当前案例已有故障码、报警标识或信号名相符的可审计资料片段；这些片段只供人工核对，不确认故障根因、阈值或维修结论。`,
    confidence: 'low',
    evidence: hits.map((hit) => sourceEvidence(
      hit.chunk.relativePath,
      hit.chunk.locator,
      `${knowledgeCitation(hit.chunk)} 检索锚点“${hit.query}”；资料原文片段（需回看原文）：${maintenanceExcerpt(hit.chunk.text)}`,
      'maintenance-source',
    )),
    caveats: [
      ...maintenanceCaveats(index, hits),
      '资料命中不是当前风机的实测数据或程序事实；必须确认厂家、机型、程序版本、生效日期和现场配置后再采用。',
    ],
    actions: hits.slice(0, 4).map((hit) => `回看 ${hit.chunk.relativePath} 的 ${hit.chunk.locator} 原文，并将其中的检查步骤或参数与当前案例实测证据逐项核对。`),
  }
}

/**
 * 只生成证据摘要和获取建议，不把最早记录自动写成根因。
 * “候选首发”需要结合程序逻辑、物理量和现场检查再确认。
 */
export function buildDiagnosticReport(
  readiness: CaseReadiness,
  timeline: UnifiedTimeline,
  sources: DiagnosticSource[],
  analysis: DiagnosticReportAnalysis = {},
): DiagnosticReport {
  const effectiveReadiness = applyCaseIntegrityWarnings(readiness, timeline.warnings)
  const findings: DiagnosticReportFinding[] = []
  const alarms = sorted(timeline.items.filter((item) => item.sourceKind === 'bachmann-alarm' && item.category === 'alarm' && item.engineeringValue === true))
  const scadaEvents = sorted(timeline.items.filter((item) => item.sourceKind === 'scada-before-fault' && item.category === 'alarm'))
  const observerTriggers = sorted(timeline.items.filter((item) =>
    item.sourceKind === 'observer-fault' && item.category === 'fault-marker',
  ))
  const states = sorted(timeline.items.filter((item) => item.sourceKind === 'bachmann-state' && item.category === 'state'))
  const integrityWarnings = timeline.warnings.filter((warning) =>
    warning.code === 'case-turbine-conflict' || warning.code === 'fault-marker-conflict' ||
    warning.code === 'case-boundary-conflict',
  )
  const integritySummary = integrityWarnings
    .map((warning) => warning.message.replace(/[。；]+$/u, ''))
    .join('；') + (integrityWarnings.length ? '。' : '')
  if (integrityWarnings.length) {
    const sourceIds = new Set(integrityWarnings.flatMap((warning) => warning.sourceIds))
    const conflictSources = timeline.sources.filter((source) => sourceIds.size === 0 || sourceIds.has(source.id))
    const shownConflictSources = representativeSources(conflictSources)
    findings.push({
      id: 'case-integrity-conflict',
      title: '案例身份与故障时间冲突',
      conclusion: integritySummary,
      confidence: 'low',
      evidence: shownConflictSources.map((source) => ({
        source: source.name,
        locator: source.relativePath,
        fact: `${source.kind} 来源，当前保留为独立证据，未跨案例合并。`,
        factKind: 'event',
      })),
      evidenceTotalCount: conflictSources.length,
      caveats: [
        ...(shownConflictSources.length < conflictSources.length
          ? [`报告列出 ${shownConflictSources.length} / ${conflictSources.length} 个跨类型、首尾兼顾的代表来源；全部来源仍保留在文件清单和时间线中。`]
          : []),
        '在风机身份或故障标记未对齐前，不得把不同来源的时间顺序、报警和波形组合成同一个根因判断。',
      ],
      actions: ['将不同风机或明显不同故障时段拆分成独立案例。', '若确认属于同一次故障，先用同一可验证事件核对设备时钟并记录校正依据，再重新分析。'],
    })
    const boundaries = [
      '报告区分时间顺序事实与根因判断；没有程序、实测或检修资料支持的内容不会写成已确认事实。',
      '原始墙上时间、来源文件和原始定位保留在报告引用中；时钟校正只影响调整后排序。',
      '存在案例身份、记录目录或故障时间冲突；报告已停止跨来源组合分析，各来源仍可在数据面板单独查看。',
    ]
    if (timeline.compactedMeasurements.length) boundaries.push('大测量来源仅在时间线中紧凑计数，原始样本仍保留在对应数据面板。')
    return {
      generatedAt: new Date().toISOString(),
      headline: integritySummary,
      confidence: effectiveReadiness.confidence,
      confidenceReason: effectiveReadiness.confidenceReason,
      findings,
      requests: effectiveReadiness.requests,
      sourceCount: sources.length,
      totalEvidenceCount: timeline.totalEvidenceCount,
      boundaries,
    }
  }

  if (alarms.length) {
    const first = alarms[0]
    findings.push({
      id: 'candidate-first-alarm',
      title: '主控报警候选顺序',
      conclusion: `按调整后时间，最早可排序的主控报警候选为“${first.label}”；这只是时间顺序事实，不等于已经确认根因。`,
      confidence: alarms.length > 1 && first.coincidentCount === 1 ? 'medium' : 'low',
      evidence: [evidence(first, `主控报警记录（${first.severity || '等级未提供'}）`)],
      caveats: [
        first.coincidentCount > 1 ? '该时刻还有同刻证据，无法据此判断同刻记录的因果先后。' : '仍需核对报警条件、状态机和物理量，排除环形缓冲、时钟偏差和连锁报警。',
        ...timeline.warnings.filter((warning) => warning.severity !== 'info').map((warning) => warning.message),
      ],
      actions: ['打开报警条件和信号溯源链，核对触发时刻的上游变量。', '结合 State、Pitch 与 Observer 录波确认是物理越限还是信号/通讯异常。'],
    })
  } else if (scadaEvents.length) {
    const first = scadaEvents[0]
    findings.push({
      id: 'scada-event-only',
      title: 'SCADA 事件线索',
      conclusion: `SCADA 文件中最早记录为“${first.label}”；SCADA 上传顺序不能替代主控 Alarm 的首发判定。`,
      confidence: 'low',
      evidence: [evidence(first, 'SCADA 上传的报警事件')],
      caveats: ['当前没有可排序的主控 Alarm 记录，不能确认首发报警或根因。'],
      actions: ['使用 Python2 故障记录软件导出 Alarm_*.bin 和匹配 symbols.xml。'],
    })
  }

  if (observerTriggers.length) {
    const trigger = observerTriggers[0]
    findings.push({
      id: 'observer-record',
      title: '变频器录波覆盖',
      conclusion: `已收到 ${new Set(timeline.items.filter((item) => item.sourceKind === 'observer-fault').map((item) => item.source.sourceId)).size} 份 Observer 证据，录波触发时间可用于与主控/SCADA 对齐，但不能单独确认故障根因。`,
      confidence: 'medium',
      evidence: [evidence(trigger, 'Observer 录波触发点')],
      caveats: ['录波通道含义和工程值只有在匹配 .dev 定义时才可靠。', '触发点时间是文件头精度，不能替代更高精度的现场录数。'],
      actions: ['核对网侧/机侧电流、电压、直流母线、转速和状态字在触发点前后的变化。'],
    })
  }

  if (states.length) {
    const labels = [...new Set(states.map((item) => item.label))].slice(0, 6)
    findings.push({
      id: 'controller-state-context',
      title: '主控状态上下文',
      conclusion: `故障窗口内记录到 ${states.length} 条状态证据，涉及${labels.length ? ` ${labels.map((label) => `“${label}”`).join('、')}` : '已定义状态'}；状态记录用于解释控制器动作，不单独证明故障根因。`,
      confidence: 'low',
      evidence: states.slice(0, 3).map((item) => evidence(item, '主控状态机记录')),
      caveats: [
        '状态记录反映控制器观察到的状态；若日志时间或状态定义不完整，不能据此还原全部物理动作。',
        ...timeline.warnings.filter((warning) => warning.code === 'unsafe-order' || warning.code === 'unplaced-records').map((warning) => warning.message),
      ],
      actions: ['将状态转移与候选首发报警、变桨动作和变频器触发点放在同一时间窗口核对。'],
    })
  }

  const alarmState = integrityWarnings.length ? undefined : alarmStateFinding(alarms, states)
  if (alarmState) findings.push(alarmState)

  const observerAnalysis = observerSummaryFinding(analysis.observer ?? [], timeline)
  if (observerAnalysis) findings.push(observerAnalysis)

  const observerFaultCodes = observerFaultCodeFinding(analysis.observer ?? [])
  if (observerFaultCodes) findings.push(observerFaultCodes)

  const pitch = timeline.items.filter((item) => item.sourceKind === 'bachmann-pitch' && item.category === 'measurement')
  const pitchSources = timeline.sources.filter((item) => item.kind === 'bachmann-pitch')
  if (pitch.length || pitchSources.length) {
    const signals = [...new Set(pitch.map((item) => item.signal || item.label))].slice(0, 8)
    findings.push({
      id: 'pitch-coverage',
      title: '变桨证据覆盖',
      conclusion: `已收到 ${pitchSources.length || 1} 个变桨来源${pitch.length ? `，时间线中可对齐 ${pitch.length} 条记录` : '，但当前记录没有可证明的绝对时间'}；三支桨叶是否跟随仍需结合完整 Pitch 通道确认。`,
      confidence: 'low',
      evidence: pitch.slice(0, 3).map((item) => evidence(item, `变桨通道${signals.length ? `：${signals.join('、')}` : ''}`)),
      caveats: [
        '变桨数据必须区分三支桨叶角度、电流、温度和跟随误差；单一通道或无绝对时间的记录不能证明变桨根因。',
        ...(timeline.excluded.pitchRowsWithoutAbsoluteTime ? [`${timeline.excluded.pitchRowsWithoutAbsoluteTime} 条 Pitch 记录没有可证明的绝对时间，未参与跨来源排序。`] : []),
      ],
      actions: ['在变桨页面按原始行检查三支桨叶的角度、驱动电流、温度和跟随误差，并与状态转换对齐。'],
    })
  }
  const pitchAnalysis = pitchFinding(analysis.pitch ?? [])
  if (pitchAnalysis) findings.push(pitchAnalysis)

  const historySources = timeline.sources.filter((item) => item.kind === 'history-export' || item.kind === 'history-cache')
  if (historySources.length) {
    findings.push({
      id: 'long-trend-coverage',
      title: '长时间趋势覆盖',
      conclusion: `已收到 ${historySources.length} 个历史趋势来源，可用于检查故障前的缓慢劣化；趋势数据的时间精度和点位单位仍需逐项确认。`,
      confidence: 'low',
      evidence: historySources.slice(0, 3).map((item) => ({
        source: item.name,
        locator: item.relativePath,
        fact: `${item.itemCount.toLocaleString()} 条历史证据${item.clockOffsetMs ? `，已校时 ${item.clockOffsetMs} ms` : ''}`,
        factKind: 'measurement',
      })),
      caveats: ['历史点定义存在不等于该时间段有实际值；未验证的单位、缩放和分钟级时间不能支撑秒级因果判断。'],
      actions: ['优先查看变桨温度，以及故障相关电压、电流、压力在故障前数小时至 24 小时的趋势。'],
    })
  }
  const trendAnalysis = historyFinding(analysis.history ?? [], analysis.qli ?? [])
  if (trendAnalysis) findings.push(trendAnalysis)

  const fastFoolsPointAvailability = buildFastFoolsPointAvailabilityCatalog(analysis.history ?? [], analysis.qli ?? [])
  const pointAvailability = fastFoolsPointAvailabilityFinding(fastFoolsPointAvailability)
  if (pointAvailability) findings.push(pointAvailability)

  // 资料引用是当前案例的人工复核入口，放在测量/时间摘要之后，且保持低置信度。
  findings.push(maintenanceFinding(analysis.knowledge, timeline, sources))

  const temporalRelation = integrityWarnings.length ? undefined : temporalRelationFinding(alarms, scadaEvents, observerTriggers, states, timeline)
  if (temporalRelation) findings.push(temporalRelation)

  const clockAnalysis = clockFinding(timeline)
  if (clockAnalysis) findings.push(clockAnalysis)

  if (!findings.length) {
    findings.push({
      id: 'insufficient-evidence',
      title: '当前证据不足',
      conclusion: '当前资料只能建立证据清单，尚不能可靠确定故障部位或首发原因。',
      confidence: 'low',
      evidence: [],
      caveats: ['不能用文件名、最早一条 SCADA 事件或未定义的原始地址推断故障原因。'],
      actions: ['优先补充资料完整性面板列出的高影响数据。'],
    })
  }

  const boundaries = [
    '报告区分时间顺序事实与根因判断；没有程序、实测或检修资料支持的内容不会写成已确认事实。',
    '原始墙上时间、来源文件和原始定位保留在报告引用中；时钟校正只影响调整后排序。',
  ]
  if (timeline.compactedMeasurements.length) boundaries.push('大测量来源仅在时间线中紧凑计数，原始样本仍保留在对应数据面板。')
  if (integrityWarnings.length) boundaries.push('存在案例身份或故障时间冲突；各来源仍可单独查看，但未跨案例合并时间关系或生成组合根因判断。')

  const headlineFinding = findings.find((finding) => finding.id === 'case-integrity-conflict') ?? findings.find((finding) =>
    finding.id === 'candidate-first-alarm' || finding.id === 'scada-event-only' || finding.id === 'observer-record' || finding.id === 'insufficient-evidence',
  ) ?? findings[0]
  return {
    generatedAt: new Date().toISOString(),
    headline: headlineFinding?.conclusion ?? '当前资料只能建立证据清单，尚不能可靠确定故障部位或首发原因。',
    confidence: effectiveReadiness.confidence,
    confidenceReason: effectiveReadiness.confidenceReason,
    findings,
    requests: effectiveReadiness.requests,
    sourceCount: sources.length,
    totalEvidenceCount: timeline.totalEvidenceCount,
    boundaries,
    ...(fastFoolsPointAvailability.entries.length ? { fastFoolsPointAvailability } : {}),
  }
}

export function reportToMarkdown(report: DiagnosticReport): string {
  const lines = [
    '# 风机故障证据诊断报告',
    '',
    `生成时间：${report.generatedAt}`,
    `证据来源：${report.sourceCount} 个 · 结构化证据：${report.totalEvidenceCount.toLocaleString()} 条`,
    `置信基础：${report.confidence}（${report.confidenceReason}）`,
    '',
    `## 当前结论`,
    '',
    report.headline,
  ]
  for (const finding of report.findings) {
    lines.push('', `## ${finding.title}`, '', `**结论（${finding.confidence}）**：${finding.conclusion}`)
    if (finding.evidence.length) {
      lines.push('', '证据：')
      for (const item of finding.evidence) lines.push(`- [${item.factKind}] ${item.fact}：${item.source} · ${item.locator}${item.time ? ` · 原始时间 ${item.time}` : ''}`)
      if ((finding.evidenceTotalCount ?? finding.evidence.length) > finding.evidence.length) {
        lines.push(`- 代表证据已列出 ${finding.evidence.length} / ${finding.evidenceTotalCount} 条；完整来源保留在诊断页面。`)
      }
    }
    if (finding.caveats.length) {
      lines.push('', '限制：')
      for (const caveat of finding.caveats) lines.push(`- ${caveat}`)
    }
    if (finding.actions.length) {
      lines.push('', '建议：')
      for (const action of finding.actions) lines.push(`- ${action}`)
    }
  }
  if (report.requests.length) {
    lines.push('', '## 建议补取的数据', '')
    for (const request of report.requests) {
      lines.push(`- ${request.title}（影响 ${request.impact}）`)
      lines.push(`  - 已有资料：${request.available}`)
      lines.push(`  - 当前能判断：${request.canDetermine}`)
      lines.push(`  - 当前缺口：${request.gap}`)
      lines.push(`  - 获取方法：${request.method}`)
      lines.push(`  - 推荐点位/范围：${request.recommendedSignals.join('、')}；${request.timeRange}`)
      lines.push(`  - 诊断帮助：${request.benefit}`)
    }
  }
  lines.push('', '## 证据边界', '')
  for (const boundary of report.boundaries) lines.push(`- ${boundary}`)
  return lines.join('\n') + '\n'
}

export function reportToJson(report: DiagnosticReport): string {
  return JSON.stringify(report, null, 2) + '\n'
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]!)
}

/**
 * 浏览器不提供可靠的静默 PDF 写入接口。此文档保留完整 Markdown 报告，供用户在系统打印对话框中另存为 PDF。
 * 所有案例字段先转义，避免报告内容作为 HTML 执行。
 */
export function reportToPrintableHtml(report: DiagnosticReport): string {
  const title = '风机故障证据诊断报告'
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    @page { margin: 16mm; }
    :root { color-scheme: light; }
    body { margin: 0; color: #202124; background: #fff; font-family: "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif; }
    main { max-width: 180mm; margin: 0 auto; }
    h1 { margin: 0 0 10mm; color: #0b57d0; font-size: 18pt; }
    pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 9.5pt/1.62 "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif; }
  </style>
</head>
<body>
  <main><h1>${title}</h1><pre>${escapeHtml(reportToMarkdown(report))}</pre></main>
</body>
</html>`
}

/**
 * 在用户点击后打开一个独立的本地打印文档。浏览器仍由用户选择是否保存为 PDF，
 * 因而报告从未离开当前设备。窗口或文档写入失败均显式返回，供界面给出恢复指引。
 */
export function openPrintableReport(
  report: DiagnosticReport,
  openWindow: PrintableReportWindowFactory = () => window.open('', '_blank', 'popup,width=960,height=800'),
): PrintableReportOpenResult {
  let printWindow: PrintableReportWindow | null
  try {
    printWindow = openWindow()
  } catch {
    return 'blocked'
  }
  if (!printWindow) return 'blocked'

  try {
    printWindow.opener = null
    printWindow.addEventListener('load', () => {
      printWindow.focus()
      printWindow.print()
    }, { once: true })
    printWindow.document.write(reportToPrintableHtml(report))
    printWindow.document.close()
    return 'opened'
  } catch {
    return 'failed'
  }
}
