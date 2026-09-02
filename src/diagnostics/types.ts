/**
 * 故障诊断数据的共享证据模型。
 *
 * 这里有意不复用 symbols 的 Channel 类型：故障记录来自多个设备，必须保留
 * 原始来源、采样精度和质量状态，不能把一个已经换算的 number 当作无来源事实。
 */

export type DiagnosticSourceKind =
  | 'observer-fault'
  | 'observer-device-definition'
  | 'bachmann-symbols'
  | 'bachmann-alarm'
  | 'bachmann-state'
  | 'bachmann-pitch'
  | 'bachmann-trip'
  | 'bachmann-stats'
  | 'bachmann-converted-log'
  | 'scada-before-fault'
  | 'history-export'
  | 'history-cache'
  | 'unknown'

export type DiagnosticQualityCode =
  | 'valid'
  | 'empty-file'
  | 'truncated'
  | 'unsupported-format'
  | 'unknown-device'
  | 'definition-missing'
  | 'definition-mismatch'
  | 'channel-unmapped'
  | 'invalid-timestamp'
  | 'clock-adjusted'
  | 'duplicate'
  | 'time-conflict'
  | 'encoding-fallback'
  | 'metadata-missing'
  | 'sampling-uncertain'
  | 'missing-value'
  | 'nonnumeric-value'
  | 'column-mismatch'
  | 'time-gap'
  | 'time-reversal'
  | 'sample-duplicate'
  | 'event-section-missing'
  | 'source-read-failed'
  | 'content-hash-unavailable'

export interface DiagnosticQuality {
  code: DiagnosticQualityCode
  severity: 'info' | 'warning' | 'error'
  message: string
}

export interface DiagnosticSource {
  id: string
  name: string
  relativePath: string
  kind: DiagnosticSourceKind
  size: number
  lastModified?: number
  /** 浏览器端计算内容哈希后填入；不能仅靠文件名判断重复。 */
  sha256?: string
  turbine?: string
  device?: string
  deviceVersion?: string
  /** 由文件名或文件头识别的 Observer 设备 ID；未解析时为空，不能与任意 .dev 视为匹配。 */
  observerDeviceId?: string
  /** 已选择或由唯一 V3.20 设备 ID 自动确认的内置 Observer/手册档案。 */
  observerProfileId?: string
  /** .flt 解析后才可确认；false 时必须提示选择/更换匹配的内置设备档案。 */
  observerDefinitionMatched?: boolean
  /**
   * 同设备 ID 的 .dev 已匹配时，仍可能没有覆盖录波中的每个地址。未映射通道
   * 只能保留原始值，但不能据此把整份正确的设备定义误判为错版。
   */
  observerUnmappedChannelCount?: number
  side?: 'controller' | 'grid' | 'machine' | 'unknown'
  faultCode?: number
  startTime?: string
  endTime?: string
  samplePeriodMs?: number
  /**
   * 识别文件类型不等于已经获得可用证据。诊断页在后台解析开始后填写此状态，
   * 资料完整性不得把 pending/failed 的文件计入可判断能力或置信度。
   */
  analysisStatus?: 'pending' | 'parsed' | 'failed'
  qualities: DiagnosticQuality[]
}

export interface EvidenceLocation {
  sourceId: string
  fileName: string
  /** 行、记录或采样点等面向用户的原文件位置。 */
  locator?: string
  /** CSV 等文本来源的一基行号。 */
  sourceRow?: number
  byteOffset?: number
  recordIndex?: number
  sampleIndex?: number
  columnIndex?: number
}

export interface EvidenceTime {
  /** 文件中原始时间，永不被时钟校正覆盖。 */
  original: string
  /** 应用用户设置的设备时钟偏移后，用于跨来源对齐的时间。 */
  normalized: string
  /** 将无时区的本地墙上时间映射到统一数轴的值；不代表 UTC。 */
  originalWallClockMs: number
  /** 仅用于排序和对齐，等于 originalWallClockMs + clockOffsetMs。 */
  normalizedWallClockMs: number
  clockOffsetMs: number
  /** 派生样本时间的显示分辨率；不提高文件头/设备时钟能证明的绝对时间精度。 */
  displayResolutionMs?: number
  precisionMs?: number
}

export type EvidenceFactKind =
  | 'program-fact'
  | 'measurement'
  | 'event'
  | 'source-metadata'
  | 'maintenance-source'
  | 'historical-case'
  | 'experience-inference'

export interface DiagnosticEvidence<T = unknown> {
  id: string
  factKind: EvidenceFactKind
  source: EvidenceLocation
  time?: EvidenceTime
  turbine?: string
  device?: string
  signal?: string
  originalName?: string
  rawValue?: T
  engineeringValue?: T
  unit?: string
  samplePeriodMs?: number
  qualities: DiagnosticQuality[]
  /** symbols/.dev/检修资料等定义来源；没有来源时不得生成假引用。 */
  definition?: EvidenceLocation
}

export interface AcquisitionRequest {
  id: string
  title: string
  available: string
  canDetermine: string
  gap: string
  method: string
  recommendedSignals: string[]
  timeRange: string
  benefit: string
  impact: 'low' | 'medium' | 'high'
}

export interface CaseReadiness {
  received: Array<{ kind: DiagnosticSourceKind; count: number; summary: string }>
  capabilities: string[]
  requests: AcquisitionRequest[]
  confidence: 'very-low' | 'low' | 'medium' | 'high'
  confidenceReason: string
}
