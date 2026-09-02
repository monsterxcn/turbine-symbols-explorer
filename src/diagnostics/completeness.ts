import { observerDefinitionIdFromName } from './fileRecognition'
import type {
  AcquisitionRequest,
  CaseReadiness,
  DiagnosticSource,
  DiagnosticSourceKind,
} from './types'
import type { TimelineWarning } from './timeline'

const LABELS: Record<DiagnosticSourceKind, string> = {
  'observer-fault': 'Observer 故障录波',
  'observer-device-definition': 'Observer 设备定义',
  'bachmann-symbols': '主控 symbols 程序表',
  'bachmann-alarm': '主控报警记录',
  'bachmann-state': '主控状态记录',
  'bachmann-pitch': '主控变桨记录',
  'bachmann-trip': '主控停机记录',
  'bachmann-stats': '主控统计记录',
  'bachmann-converted-log': '已转换的主控日志',
  'scada-before-fault': 'SCADA 故障五分钟数据',
  'history-export': '历史趋势数据',
  'history-cache': 'FastFools 本地缓存',
  unknown: '未识别文件',
}

export function diagnosticKindNeedsParsing(kind: DiagnosticSourceKind): boolean {
  return kind === 'observer-fault' || kind === 'observer-device-definition' ||
    /^bachmann-(symbols|alarm|state|pitch|trip|stats)$/.test(kind) ||
    kind === 'scada-before-fault' || kind === 'history-export' || kind === 'history-cache'
}

export function resolveDiagnosticAnalysisStatus(
  source: DiagnosticSource,
  parsedPaths: ReadonlySet<string>,
  failedPaths: ReadonlySet<string>,
): DiagnosticSource['analysisStatus'] {
  if (!diagnosticKindNeedsParsing(source.kind)) return source.analysisStatus
  if (parsedPaths.has(source.relativePath)) return 'parsed'
  if (
    failedPaths.has(source.relativePath) ||
    source.qualities.some((quality) => quality.severity === 'error' || quality.code === 'duplicate')
  ) return 'failed'
  return 'pending'
}

const request = (
  id: string,
  title: string,
  available: string,
  canDetermine: string,
  gap: string,
  method: string,
  recommendedSignals: string[],
  timeRange: string,
  benefit: string,
  impact: AcquisitionRequest['impact'],
): AcquisitionRequest => ({
  id,
  title,
  available,
  canDetermine,
  gap,
  method,
  recommendedSignals,
  timeRange,
  benefit,
  impact,
})

export function assessCaseReadiness(sources: DiagnosticSource[]): CaseReadiness {
  const usable = sources.filter(
    (source) => source.analysisStatus !== 'pending' && source.analysisStatus !== 'failed' &&
      !source.qualities.some((quality) => quality.severity === 'error' || quality.code === 'duplicate'),
  )
  const receivedCounts = new Map<DiagnosticSourceKind, number>()
  const unavailableCounts = new Map<DiagnosticSourceKind, number>()
  for (const source of sources) {
    receivedCounts.set(source.kind, (receivedCounts.get(source.kind) ?? 0) + 1)
    if (!usable.includes(source)) {
      unavailableCounts.set(source.kind, (unavailableCounts.get(source.kind) ?? 0) + 1)
    }
  }
  const counts = new Map<DiagnosticSourceKind, number>()
  for (const source of usable) counts.set(source.kind, (counts.get(source.kind) ?? 0) + 1)
  const has = (...kinds: DiagnosticSourceKind[]) => kinds.some((kind) => counts.has(kind))
  const received = [...receivedCounts.entries()].map(([kind, count]) => ({
    kind,
    count,
    summary: `${LABELS[kind]} ${count} 个${unavailableCounts.get(kind)
      ? `（${unavailableCounts.get(kind)} 个尚不可用于分析）`
      : ''}`,
  }))
  const capabilities: string[] = []
  const requests: AcquisitionRequest[] = []

  const hasScada = has('scada-before-fault')
  // 已转换 HTML/TXT 当前只作为收到的文件保留，尚未进入严格解析和统一时间线，
  // 因而不能替代 Alarm_*.bin 来宣称已获得主控报警顺序。
  const hasAlarm = has('bachmann-alarm')
  const hasState = has('bachmann-state')
  const hasPitch = has('bachmann-pitch')
  const hasSymbols = has('bachmann-symbols')
  const hasFlt = has('observer-fault')
  const hasDev = has('observer-device-definition')
  const receivedDev = receivedCounts.has('observer-device-definition')
  const hasHistory = has('history-export', 'history-cache')
  const fltSources = usable.filter((source) => source.kind === 'observer-fault')
  const devSources = usable.filter((source) => source.kind === 'observer-device-definition')
  const definitionStatusKnown = fltSources.length > 0 && fltSources.every((source) => source.observerDefinitionMatched != null)
  const missingStrictDefinitions = fltSources.filter((source) => {
    if (source.observerDefinitionMatched != null) return !source.observerDefinitionMatched
    const hintedId = source.observerDeviceId
    return hintedId != null && !devSources.some((definition) =>
      definition.observerDeviceId === hintedId || observerDefinitionIdFromName(definition.name) === hintedId,
    ) || hintedId == null && devSources.length !== 1
  })
  const hasStrictDev = hasFlt && missingStrictDefinitions.length === 0
  const partiallyMappedFlt = fltSources.filter((source) =>
    source.observerDefinitionMatched && (source.observerUnmappedChannelCount ?? 0) > 0,
  )
  const unmappedChannelCount = partiallyMappedFlt.reduce(
    (count, source) => count + (source.observerUnmappedChannelCount ?? 0),
    0,
  )

  if (hasScada) capabilities.push('可以用 SCADA 五分钟数据粗筛故障时刻和主要电气量变化。')
  if (hasAlarm) capabilities.push('可以按时间识别首发报警并区分后续连锁报警。')
  if (hasState) capabilities.push('可以核对故障前后控制器和子系统的状态变化。')
  if (hasPitch) capabilities.push('可以比较三支桨叶的动作、跟随误差和变桨相关信号。')
  if (hasFlt && hasStrictDev) {
    capabilities.push(partiallyMappedFlt.length
      ? `可以还原已由严格匹配 .dev 定义的变频器录波通道、工程值和触发点；另有 ${unmappedChannelCount} 个通道仅保留原始地址和值。`
      : '可以还原变频器内部录波通道、工程值和触发点。')
  }
  else if (hasFlt) capabilities.push('可以读取录波文件头和原始地址，但不能可靠命名通道或换算单位。')
  if (hasHistory) capabilities.push('可以查看故障前后更长时间范围的趋势和缓慢劣化。')

  if (!hasScada) {
    requests.push(request(
      'need-scada',
      '补充 SCADA 故障五分钟数据',
      received.length ? received.map((item) => item.summary).join('、') : '尚未收到可识别数据',
      '现有高精度记录可用于局部分析。',
      '缺少统一的故障概览和主要运行量。',
      '从 SCADA 自动故障文件或后台导出 beforefault CSV。',
      ['风速', '转速', '有功/无功', '三相电压电流', '桨距角', '主要报警信号'],
      '故障前后至少 5 分钟',
      '帮助确定故障时刻、运行工况以及是否为全场或单机事件。',
      'medium',
    ))
  }
  if (!hasAlarm) {
    requests.push(request(
      'need-alarm',
      '补充巴赫曼主控报警记录',
      received.length ? received.map((item) => item.summary).join('、') : '尚未收到可识别数据',
      hasScada ? '可以粗略看到 SCADA 已上传的报警。' : '暂时不能可靠确定报警顺序。',
      '缺少毫秒级或控制周期级报警先后，无法可靠确认首发报警。',
      '使用 Python2 故障记录软件导出完整故障文件夹，并保留 Alarm_*.bin。',
      ['Alarm 日志', '完整 symbols.xml'],
      '覆盖首发故障前后全部循环日志文件',
      '用于确定首发报警，避免把连锁停机报警误判为根因。',
      'high',
    ))
  }
  if (!hasState && (hasAlarm || hasScada)) {
    requests.push(request(
      'need-state',
      '补充主控状态机记录',
      '已有故障或报警数据',
      '可以确认报警时刻，但不能完整还原控制器动作过程。',
      '缺少故障前后的状态转换。',
      '用故障记录软件导出 State_*.bin。',
      ['Controller 状态', 'Pcs 状态', 'PitchSystem 状态'],
      '与 Alarm 日志相同时间范围',
      '用于判断报警发生时机组处于启动、并网、停机还是故障处理阶段。',
      'medium',
    ))
  }
  if ((hasAlarm || hasState) && !hasSymbols) {
    requests.push(request(
      'need-symbols',
      '补充与主控日志匹配的 symbols.xml',
      '已有巴赫曼日志',
      '可以读取部分时间和原始记录。',
      '没有程序版本和通道定义，无法可靠解释状态、报警与变量。',
      '从同一次故障记录文件夹或对应程序版本中取得 symbols.xml。',
      ['程序版本', 'Channel 定义', 'State Machine 定义'],
      '必须与产生日志的控制器版本一致',
      '用于恢复变量名称、单位、报警逻辑和信号溯源。',
      'high',
    ))
  }
  if (hasFlt && !hasStrictDev) {
    const definitionGap = hasDev
      ? definitionStatusKnown
        ? '已有 .dev，但至少一份未与对应 .flt 的设备 ID 严格匹配。'
        : '已有 .dev，但仅凭文件名尚未能证明它与每份 .flt 的文件头设备 ID 严格匹配。'
      : receivedDev
        ? '已收到 .dev，但设备定义解析失败或内容重复，当前没有可用于匹配的定义。'
        : '没有提供任何 .dev 设备定义。'
    requests.push(request(
      'need-observer-dev',
      '补充匹配的 Observer .dev 设备定义',
      '已有 .flt 故障录波',
      '可以读取设备 ID、故障码、时间、采样参数和原始地址。',
      definitionGap + ' 因此无法可靠解释通道名、数据类型、比例和单位。',
      '从打开该录波的 Observer 版本 devices 目录取得同 ID 的 .dev 文件。',
      ['与文件头一致的 afe/inu 设备定义'],
      '与录波设备 ID 和软件代次严格一致',
      '用于把原始地址和值还原成可诊断的电压、电流、母线和转速波形。',
      'high',
    ))
  }
  if (partiallyMappedFlt.length) {
    requests.push(request(
      'need-observer-channel-coverage',
      '核对 Observer 定义中的未映射录波地址',
      `已有严格匹配设备 ID 的 .dev，${unmappedChannelCount} 个录波通道仍未找到定义。`,
      '可以分析已映射通道的工程值和触发点。',
      '未映射通道只能显示原始地址和值，不能猜测其名称、比例或单位。',
      '从同一 Observer 版本的 devices 目录确认该设备的完整 .dev，并核对录波头地址。',
      ['录波头中未映射的地址', '同设备 ID、同软件代次的 .dev'],
      '与当前 .flt 同一设备、同一软件代次',
      '补齐后可把未映射的原始通道纳入波形和报告；若仍无定义，应继续保持原始值展示。',
      'medium',
    ))
  }
  if (!hasHistory && (hasScada || hasAlarm || hasFlt)) {
    requests.push(request(
      'need-history',
      '视故障现象补充长时间历史趋势',
      '已有故障时刻附近的数据',
      '可以分析故障瞬间及附近过程。',
      '不能判断温度、压力和电气量是否在此前数小时持续劣化。',
      '使用 FastFools ExportHisData 导出秒级或分钟级历史数据。',
      ['变桨温度', '电压/电流', '液压压力', '功率', '相关报警计数'],
      '温度建议前后 24 小时且 1 分钟；瞬态量按需使用 1 秒',
      '用于区分缓慢劣化、临界工况和一次性瞬态。',
      'low',
    ))
  }

  const highGaps = requests.filter((item) => item.impact === 'high').length
  const evidenceFamilies = [hasScada, hasAlarm, hasState, hasFlt && hasStrictDev, hasHistory].filter(Boolean).length
  let confidence: CaseReadiness['confidence'] = 'very-low'
  if (evidenceFamilies >= 4 && highGaps === 0) confidence = 'high'
  else if (evidenceFamilies >= 2 && highGaps <= 1) confidence = 'medium'
  else if (evidenceFamilies >= 1) confidence = 'low'
  const confidenceReason = highGaps
    ? `仍有 ${highGaps} 项高影响证据缺口，诊断结论必须降低置信度。`
    : evidenceFamilies
      ? `已覆盖 ${evidenceFamilies} 类互补证据，可进行交叉验证。`
      : '尚无足以支撑诊断的可识别证据。'

  return { received, capabilities, requests, confidence, confidenceReason }
}

/**
 * 文件种类互补不代表它们属于同一次故障。跨风机或尚未解释的故障标记冲突
 * 必须覆盖按资料数量计算出的置信基础，直到用户拆分案例或用可验证事件完成校时。
 */
export function applyCaseIntegrityWarnings(
  readiness: CaseReadiness,
  warnings: Pick<TimelineWarning, 'code' | 'message'>[],
): CaseReadiness {
  const conflicts = warnings.filter((warning) =>
    warning.code === 'case-turbine-conflict' || warning.code === 'fault-marker-conflict' ||
    warning.code === 'case-boundary-conflict',
  )
  if (!conflicts.length) return readiness
  const summary = conflicts.map((warning) => warning.message.replace(/[。；]+$/u, '')).join('；') + '。'
  return {
    ...readiness,
    confidence: 'very-low',
    confidenceReason: `当前来源不能作为同一次故障进行交叉诊断：${summary}`,
  }
}
