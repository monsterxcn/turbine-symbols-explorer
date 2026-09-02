import type { DiagnosticQuality } from './types'
import type { ObserverProfileId } from './observerProfileCatalog'

export type ObserverValueType = 'signed' | 'unsigned' | 'float' | 'bit'

export interface ObserverVariableDefinition {
  section: 'par' | 'var' | string
  name: string
  address: number
  hint: string
  unit: string
  qbit: number
  min?: number
  max?: number
  type: ObserverValueType
}

export interface ObserverDeviceDefinition {
  id: string
  fileName: string
  cycleMicroseconds?: number
  variables: ObserverVariableDefinition[]
  /** 同一字地址可同时定义一个 word 变量和多个 bit 别名。 */
  definitionsByAddress: Map<number, ObserverVariableDefinition[]>
  /** 用于录波解码的规范定义：优先完整 word；不能唯一确定时不映射。 */
  byAddress: Map<number, ObserverVariableDefinition>
}

export interface ObserverDefinitionCandidate {
  definition: ObserverDeviceDefinition
  /** 内容指纹必须来自完整 .dev 文件，而不是文件名。计算失败时不会阻止单一定义解码。 */
  contentHash?: string
}

export interface ObserverDefinitionSelection {
  definitions: Map<string, ObserverDeviceDefinition>
  ambiguousIds: Set<string>
  /** 同 ID 多份定义中至少一份无法计算内容指纹，无法证明它们完全一致。 */
  hashUnavailableIds: Set<string>
}

export interface ObserverChannelDefinitionSelection {
  definition?: ObserverDeviceDefinition
  /** 参与实际地址比较的候选定义。 */
  candidates: ObserverDeviceDefinition[]
  /** 无法安全选择时给出的可审计原因。 */
  reason?: string
}

export interface ObserverFaultHeader {
  formatMarker: number
  deviceId: string
  side: 'grid' | 'machine'
  faultCode: number
  faultCodeHex: string
  timestamp: string
  timestampDate: Date
  sampleLength: number
  sampleDivisor: number
  samplePeriodMs: number
  postTriggerSamples: number
  triggerSampleIndex: number
  channelCount: number
  channelAddresses: number[]
  dataOffset: number
  expectedDataBytes: number
  trailingBytes: number
}

export interface ObserverChannel {
  index: number
  address: number
  addressHex: string
  definition?: ObserverVariableDefinition
  raw: Float64Array
  engineering: Float64Array
  qualities: DiagnosticQuality[]
}

export interface ObserverFaultRecord {
  fileName: string
  turbine?: string
  /** 内置定义与故障手册必须来自同一现场设备档案。 */
  observerProfileId?: ObserverProfileId
  observerProfileName?: string
  observerVersion?: string
  faultManual?: string
  /** 实际用于工程值换算的 .dev 来源；没有严格匹配定义时为空。 */
  definitionFileName?: string
  header: ObserverFaultHeader
  channels: ObserverChannel[]
  qualities: DiagnosticQuality[]
}

function normalizedDefinitionPath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '')
}

/**
 * A .dev is support material, not a measurement source. Keep the association
 * strict so the UI only presents a definition as active when the worker used
 * that exact path to decode the selected recording.
 */
export function observerDefinitionAppliedToRecord(
  record: Pick<ObserverFaultRecord, 'definitionFileName'>,
  definitionPath: string,
): boolean {
  return Boolean(record.definitionFileName) &&
    normalizedDefinitionPath(record.definitionFileName!) === normalizedDefinitionPath(definitionPath)
}

export type ObserverParseErrorCode =
  | 'empty-file'
  | 'truncated'
  | 'unsupported-format'
  | 'unknown-device'
  | 'invalid-timestamp'
  | 'definition-mismatch'
  | 'invalid-definition'

export class ObserverParseError extends Error {
  readonly code: ObserverParseErrorCode
  readonly offset?: number

  constructor(
    code: ObserverParseErrorCode,
    message: string,
    offset?: number,
  ) {
    super(message)
    this.name = 'ObserverParseError'
    this.code = code
    this.offset = offset
  }
}

const SUPPORTED_DEVICE = /^(afe|inu)_v\d+\.\d+$/i
const KNOWN_TYPES = new Set<ObserverValueType>(['signed', 'unsigned', 'float', 'bit'])
const textDecoder = () => new TextDecoder('gb18030')

function definitionId(fileName: string, fields: Record<string, string>): string {
  const fromDevice = fields.name?.trim()
  if (fromDevice && SUPPORTED_DEVICE.test(fromDevice)) return fromDevice.toLowerCase()
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.dev(?:\.bak)?$/i, '')
  return base.toLowerCase()
}

/** 浏览器原生 TextDecoder 支持 GB18030，避免把中文说明解码成乱码。 */
export function decodeObserverDefinition(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  try {
    return textDecoder().decode(view)
  } catch (error) {
    throw new ObserverParseError(
      'invalid-definition',
      `无法按 GB18030 解码设备定义：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

export function parseObserverDeviceDefinition(
  text: string,
  fileName: string,
): ObserverDeviceDefinition {
  const variables: ObserverVariableDefinition[] = []
  const deviceFields: Record<string, string> = {}
  let section = ''
  let fields: Record<string, string> = {}

  const flush = () => {
    if (section === 'device') Object.assign(deviceFields, fields)
    if ((section === 'par' || section === 'var') && fields.address) {
      const address = Number.parseInt(fields.address, 0)
      const type = (fields.type || '').toLowerCase() as ObserverValueType
      if (!Number.isFinite(address) || !KNOWN_TYPES.has(type) || !fields.name) {
        throw new ObserverParseError(
          'invalid-definition',
          `设备定义 ${fileName} 中存在不完整通道：${fields.name || fields.address || '未知记录'}。`,
        )
      }
      const number = (value: string | undefined): number | undefined => {
        if (value == null || value === '') return undefined
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
      }
      variables.push({
        section,
        name: fields.name,
        address,
        hint: fields.hint || '',
        unit: fields.unit || '',
        qbit: number(fields.qbit) ?? 0,
        min: number(fields.min),
        max: number(fields.max),
        type,
      })
    }
  }

  for (const originalLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = originalLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    const sectionMatch = line.match(/^\[([^\]]+)\]$/)
    if (sectionMatch) {
      flush()
      section = sectionMatch[1].trim().toLowerCase()
      fields = {}
      continue
    }
    const equals = line.indexOf('=')
    if (equals > 0) fields[line.slice(0, equals).trim().toLowerCase()] = line.slice(equals + 1).trim()
  }
  flush()

  const id = definitionId(fileName, deviceFields)
  if (!SUPPORTED_DEVICE.test(id)) {
    throw new ObserverParseError(
      'invalid-definition',
      `无法从 ${fileName} 确定设备 ID；文件名应类似 inu_v2.0.dev。`,
    )
  }
  if (variables.length === 0) {
    throw new ObserverParseError('invalid-definition', `${fileName} 中没有可用的 [par] 或 [var] 通道。`)
  }
  const definitionsByAddress = new Map<number, ObserverVariableDefinition[]>()
  for (const variable of variables) {
    const candidates = definitionsByAddress.get(variable.address) ?? []
    candidates.push(variable)
    definitionsByAddress.set(variable.address, candidates)
  }
  const byAddress = new Map<number, ObserverVariableDefinition>()
  for (const [address, candidates] of definitionsByAddress) {
    const wordDefinitions = candidates.filter((candidate) => candidate.type !== 'bit')
    if (wordDefinitions.length > 1) {
      throw new ObserverParseError(
        'invalid-definition',
        `${fileName} 中地址 ${hex(address, 4)} 有多个完整字定义，无法确定唯一通道。`,
      )
    }
    // .flt 头只保存字地址，没有 bit 位号。因此共享地址必须采用完整 word 定义；
    // 只有一个独立 bit 定义时才可安全映射，多个 bit 别名不能靠排列顺序猜测。
    const canonical = wordDefinitions[0] ?? (candidates.length === 1 ? candidates[0] : undefined)
    if (canonical) byAddress.set(address, canonical)
  }
  const cycleMicroseconds = Number(deviceFields.cycle)
  return {
    id,
    fileName,
    cycleMicroseconds: Number.isFinite(cycleMicroseconds) ? cycleMicroseconds : undefined,
    variables,
    definitionsByAddress,
    byAddress,
  }
}

/**
 * 合并用户一次导入的设备定义。相同 ID 的不同内容不能靠导入顺序决定，
 * 否则同一录波可能被静默套用错误 qbit、类型或单位。
 */
export function selectObserverDefinitions(candidates: ObserverDefinitionCandidate[]): ObserverDefinitionSelection {
  const definitions = new Map<string, ObserverDeviceDefinition>()
  const firstById = new Map<string, ObserverDefinitionCandidate>()
  const ambiguousIds = new Set<string>()
  const hashUnavailableIds = new Set<string>()
  for (const candidate of candidates) {
    const id = candidate.definition.id
    if (ambiguousIds.has(id)) continue
    const previous = firstById.get(id)
    if (!previous) {
      firstById.set(id, candidate)
      definitions.set(id, candidate.definition)
      continue
    }
    if (previous.contentHash && candidate.contentHash && previous.contentHash === candidate.contentHash) continue
    definitions.delete(id)
    firstById.delete(id)
    ambiguousIds.add(id)
    if (!previous.contentHash || !candidate.contentHash) hashUnavailableIds.add(id)
  }
  return { definitions, ambiguousIds, hashUnavailableIds }
}

function variableIdentity(variable: ObserverVariableDefinition | undefined): string {
  if (!variable) return ''
  return JSON.stringify([
    variable.section,
    variable.name,
    variable.address,
    variable.hint,
    variable.unit,
    variable.qbit,
    variable.type,
  ])
}

/**
 * 按 .flt 头中真正出现的地址选择 .dev。不同小版本常会在未录波的地址上
 * 增删变量，因此不能再用整份文件哈希把整组定义判成歧义。
 * 覆盖地址最多的候选优先；同样覆盖范围但实际地址语义不同则保守拒绝。
 */
export function selectObserverDefinitionForChannels(
  candidates: ObserverDefinitionCandidate[],
  deviceId: string,
  channelAddresses: number[],
): ObserverChannelDefinitionSelection {
  const matching = candidates
    .filter((candidate) => candidate.definition.id === deviceId)
    .map((candidate) => candidate.definition)
  if (!matching.length) {
    return { candidates: [], reason: `缺少 ${deviceId}.dev 设备定义。` }
  }
  const addresses = [...new Set(channelAddresses.filter((address) => address !== 0))]
  if (!addresses.length) {
    return { candidates: matching, reason: '录波头中的通道地址全部为 0，无法按地址核验设备定义。' }
  }
  const scored = matching.map((definition) => ({
    definition,
    coverage: addresses.reduce((count, address) => count + (definition.byAddress.has(address) ? 1 : 0), 0),
  }))
  const maxCoverage = Math.max(...scored.map((item) => item.coverage))
  if (maxCoverage === 0) {
    return { candidates: matching, reason: `${matching.map((item) => item.fileName).join('、')} 均未定义录波中的实际地址。` }
  }
  const best = scored.filter((item) => item.coverage === maxCoverage).map((item) => item.definition)
  const signatures = new Set(best.map((definition) => addresses.map((address) => variableIdentity(definition.byAddress.get(address))).join('\u0001')))
  if (signatures.size > 1) {
    const differingAddresses = addresses.filter((address) => {
      const identities = new Set(best.map((definition) => variableIdentity(definition.byAddress.get(address))))
      return identities.size > 1
    })
    return {
      candidates: best,
      reason: `设备 ID ${deviceId} 的多个 .dev 在录波实际地址 ${differingAddresses.map((address) => hex(address, 4)).join('、')} 上定义冲突，已拒绝自动换算。`,
    }
  }
  return { definition: best[0], candidates: best }
}

function ensure(view: DataView, offset: number, length: number, label: string) {
  if (offset < 0 || offset + length > view.byteLength) {
    throw new ObserverParseError('truncated', `文件在${label}处截断（偏移 ${offset}）。`, offset)
  }
}

function readUint32(view: DataView, offset: number, label: string): number {
  ensure(view, offset, 4, label)
  return view.getUint32(offset, true)
}

function readCString(bytes: Uint8Array, offset: number, maximumLength = 32): { value: string; next: number } {
  const endLimit = Math.min(bytes.length, offset + maximumLength)
  let end = offset
  while (end < endLimit && bytes[end] !== 0) end += 1
  if (end === endLimit) {
    throw new ObserverParseError('unsupported-format', '文件头缺少设备 ID 结束符。', offset)
  }
  return { value: new TextDecoder('ascii').decode(bytes.subarray(offset, end)), next: end + 1 }
}

function localIso(year: number, month: number, day: number, hour: number, minute: number, second: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`
}

function hex(value: number, width: number): string {
  return `0x${value.toString(16).toUpperCase().padStart(width, '0')}`
}

export function parseObserverFaultHeader(bytes: ArrayBuffer | Uint8Array): ObserverFaultHeader {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength === 0) throw new ObserverParseError('empty-file', '录波文件为空。')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (readUint32(view, 0, '格式标记') !== 100) {
    throw new ObserverParseError('unsupported-format', '不是受支持的 Observer .flt 文件（格式标记不是 100）。')
  }
  const id = readCString(data, 4)
  const deviceId = id.value.toLowerCase()
  if (!SUPPORTED_DEVICE.test(deviceId)) {
    throw new ObserverParseError('unknown-device', `不认识录波设备 ID“${id.value}”，不会猜测其数据布局。`, 4)
  }
  let cursor = id.next
  ensure(view, cursor, 2, '格式版本')
  const formatMarker = view.getUint16(cursor, true)
  cursor += 2
  const faultCode = readUint32(view, cursor, '故障码')
  cursor += 4
  const dateParts: number[] = []
  for (const label of ['年', '月', '日', '时', '分', '秒']) {
    dateParts.push(readUint32(view, cursor, label))
    cursor += 4
  }
  const [year, month, day, hour, minute, second] = dateParts
  const timestampDate = new Date(year, month - 1, day, hour, minute, second)
  if (
    year < 2000 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31 ||
    hour > 23 || minute > 59 || second > 59 || Number.isNaN(timestampDate.getTime())
  ) {
    throw new ObserverParseError('invalid-timestamp', '录波文件头包含无效日期时间。', cursor - 24)
  }
  const sampleLength = readUint32(view, cursor, '采样点数')
  cursor += 4
  const sampleDivisor = readUint32(view, cursor, '采样分频')
  cursor += 4
  const postTriggerSamples = readUint32(view, cursor, '故障后采样点数')
  cursor += 4
  const channelCount = readUint32(view, cursor, '通道数量')
  cursor += 4
  readUint32(view, cursor, '保留字段')
  cursor += 4

  if (sampleLength < 1 || sampleLength > 10_000_000) {
    throw new ObserverParseError('unsupported-format', `采样点数 ${sampleLength} 超出安全范围。`)
  }
  if (sampleDivisor < 1 || sampleDivisor > 1_000_000) {
    throw new ObserverParseError('unsupported-format', `采样分频 ${sampleDivisor} 超出安全范围。`)
  }
  if (channelCount < 1 || channelCount > 256) {
    throw new ObserverParseError('unsupported-format', `通道数量 ${channelCount} 超出安全范围。`)
  }
  if (postTriggerSamples > sampleLength) {
    throw new ObserverParseError('unsupported-format', '故障后采样点数大于总采样点数。')
  }
  ensure(view, cursor, channelCount * 2, '通道地址')
  const channelAddresses = Array.from({ length: channelCount }, (_, index) =>
    view.getUint16(cursor + index * 2, true),
  )
  cursor += channelCount * 2
  const expectedDataBytes = sampleLength * channelCount * 4
  ensure(view, cursor, expectedDataBytes, '录波数据')
  return {
    formatMarker,
    deviceId,
    side: deviceId.startsWith('afe_') ? 'grid' : 'machine',
    faultCode,
    faultCodeHex: hex(faultCode, 4),
    timestamp: localIso(year, month, day, hour, minute, second),
    timestampDate,
    sampleLength,
    sampleDivisor,
    samplePeriodMs: sampleDivisor * 0.5,
    postTriggerSamples,
    triggerSampleIndex: sampleLength - postTriggerSamples,
    channelCount,
    channelAddresses,
    dataOffset: cursor,
    expectedDataBytes,
    trailingBytes: data.byteLength - cursor - expectedDataBytes,
  }
}

function turbineFromName(fileName: string): string | undefined {
  const baseName = fileName.replace(/^.*[\\/]/, '')
  const match = baseName.match(/^([^\s#]+)[\s#]/)
  return match?.[1]
}

function rawValue(view: DataView, offset: number, definition?: ObserverVariableDefinition): number {
  if (!definition) return view.getUint32(offset, true)
  switch (definition.type) {
    case 'float':
      return view.getFloat32(offset, true)
    case 'unsigned':
    case 'bit':
      return view.getUint32(offset, true)
    case 'signed':
      // v2 固件把 16 位有符号量写入 32 位槽但未做符号扩展；v3 的 signed 通道使用 int32。
      return definition.qbit > 0 || view.getUint16(offset + 2, true) === 0
        ? view.getInt16(offset, true)
        : view.getInt32(offset, true)
  }
}

function engineeringValue(raw: number, definition?: ObserverVariableDefinition): number {
  if (!definition) return raw
  if (definition.type === 'float') return raw
  if (definition.type === 'bit') return (raw >>> definition.qbit) & 1
  return raw / 2 ** definition.qbit
}

export function parseObserverFault(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  definition?: ObserverDeviceDefinition,
): ObserverFaultRecord {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const header = parseObserverFaultHeader(data)
  if (definition && definition.id !== header.deviceId) {
    throw new ObserverParseError(
      'definition-mismatch',
      `录波需要 ${header.deviceId}.dev，但提供的是 ${definition.id}.dev；已拒绝错误换算。`,
    )
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const qualities: DiagnosticQuality[] = []
  if (header.channelAddresses.every((address) => address === 0)) {
    qualities.push({
      code: 'channel-unmapped',
      severity: 'warning',
      message: '录波头中的通道地址全部为 0，无法可靠映射信号；仅保留各通道槽位的原始值。',
    })
  }
  if (!definition) {
    qualities.push({
      code: 'definition-missing',
      severity: 'warning',
      message: `缺少 ${header.deviceId}.dev，只显示原始地址和值。`,
    })
  }
  if (header.trailingBytes > 0) {
    qualities.push({
      code: 'valid',
      severity: 'info',
      message: `有效录波后有 ${header.trailingBytes} 字节尾部填充，已按文件头声明忽略。`,
    })
  }
  const channels: ObserverChannel[] = header.channelAddresses.map((address, channelIndex) => {
    const channelDefinition = definition?.byAddress.get(address)
    const channelQualities: DiagnosticQuality[] = []
    if (definition && !channelDefinition) {
      channelQualities.push({
        code: 'channel-unmapped',
        severity: 'warning',
        message: `${definition.fileName} 未定义地址 ${hex(address, 4)}，保留原始值。`,
      })
    }
    const raw = new Float64Array(header.sampleLength)
    const engineering = new Float64Array(header.sampleLength)
    const base = header.dataOffset + channelIndex * header.sampleLength * 4
    for (let sample = 0; sample < header.sampleLength; sample += 1) {
      const value = rawValue(view, base + sample * 4, channelDefinition)
      raw[sample] = value
      engineering[sample] = engineeringValue(value, channelDefinition)
    }
    return {
      index: channelIndex,
      address,
      addressHex: hex(address, 4),
      definition: channelDefinition,
      raw,
      engineering,
      qualities: channelQualities,
    }
  })
  return {
    fileName,
    turbine: turbineFromName(fileName),
    definitionFileName: definition?.fileName,
    header,
    channels,
    qualities,
  }
}

export function observerTimeMs(record: ObserverFaultRecord, sampleIndex: number): number {
  return (sampleIndex - record.header.triggerSampleIndex) * record.header.samplePeriodMs
}

export interface ObserverChannelStatistics {
  minimum: number
  maximum: number
  average: number
  atTrigger: number
  beforeTrigger: number
  afterTrigger: number
}

export function observerChannelStatistics(
  record: ObserverFaultRecord,
  channel: ObserverChannel,
): ObserverChannelStatistics {
  const values = channel.engineering
  let minimum = Number.POSITIVE_INFINITY
  let maximum = Number.NEGATIVE_INFINITY
  let sum = 0
  for (const value of values) {
    minimum = Math.min(minimum, value)
    maximum = Math.max(maximum, value)
    sum += value
  }
  const trigger = Math.min(record.header.triggerSampleIndex, values.length - 1)
  return {
    minimum,
    maximum,
    average: sum / values.length,
    atTrigger: values[trigger],
    beforeTrigger: values[Math.max(0, trigger - 1)],
    afterTrigger: values[Math.min(values.length - 1, trigger + 1)],
  }
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function observerFaultCsv(record: ObserverFaultRecord, engineering = true): string {
  const channelNames = record.channels.map((channel) => channel.definition?.name || channel.addressHex)
  const units = record.channels.map((channel) => channel.definition?.unit || '')
  const lines = [
    ['sample', 'time_ms', ...channelNames].map(csvCell).join(','),
    ['', '', ...units].map(csvCell).join(','),
  ]
  for (let sample = 0; sample < record.header.sampleLength; sample += 1) {
    lines.push([
      sample,
      observerTimeMs(record, sample),
      ...record.channels.map((channel) => engineering ? channel.engineering[sample] : channel.raw[sample]),
    ].map(csvCell).join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function observerFaultJson(record: ObserverFaultRecord): string {
  return JSON.stringify({
    fileName: record.fileName,
    turbine: record.turbine,
    observerProfileId: record.observerProfileId,
    observerProfileName: record.observerProfileName,
    observerVersion: record.observerVersion,
    faultManual: record.faultManual,
    definitionFileName: record.definitionFileName,
    header: { ...record.header, timestampDate: record.header.timestampDate.toISOString() },
    qualities: record.qualities,
    channels: record.channels.map((channel) => ({
      index: channel.index,
      address: channel.addressHex,
      definition: channel.definition,
      qualities: channel.qualities,
      raw: Array.from(channel.raw),
      engineering: Array.from(channel.engineering),
    })),
  }, null, 2)
}
