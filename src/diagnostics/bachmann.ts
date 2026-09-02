import type { DiagnosticQuality } from './types'

export interface BachmannAlarmDefinition {
  index: number
  name: string
  displayName: string
  description: string
  level: string
  reset: string
  category: string
}

export interface BachmannAlarmSymbols {
  channelsVersion: number
  controllerCycleSeconds: number
  alarms: BachmannAlarmDefinition[]
}

export interface BachmannStateMachineDefinition {
  index: number
  name: string
  channelName: string
  states: string[]
}

export interface BachmannStateSymbols {
  channelsVersion: number
  controllerCycleSeconds: number
  machines: BachmannStateMachineDefinition[]
}

export interface BachmannStateRecord {
  sourceFile: string
  byteOffset: number
  machineIndex: number
  stateIndex: number
  unixLikeSeconds: number
  cycleOffset: number
  controllerLocalTimestamp: string
  controllerLocalMilliseconds: number
  machine: BachmannStateMachineDefinition
  /** symbols.xml 中的完整状态名。 */
  stateName: string
  /** 旧 StateLog HTML 会移除状态机前缀；仅用于兼容显示。 */
  displayStateName: string
}

export interface BachmannStateRow {
  controllerLocalTimestamp: string
  controllerLocalMilliseconds: number
  changes: Array<{ machineIndex: number; machineName: string; stateIndex: number; stateName: string }>
  records: BachmannStateRecord[]
}

export interface BachmannStateFile {
  sourceFile: string
  channelsVersion: number
  records: BachmannStateRecord[]
  rows: BachmannStateRow[]
  trailingBytes: number
  qualities: DiagnosticQuality[]
}

export type BachmannNumericLogKind = 'pitch' | 'trip' | 'stats'

export interface BachmannNumericChannelDefinition {
  index: number
  name: string
  sourceName: string
  statistic?: 'raw-sample' | 'minimum' | 'maximum' | 'sum' | 'std-deviation' | 'average'
  unit: string
  /** symbols 的 DisplayUnits；可能与控制器内部 SI 单位不同，不能直接当作原始值单位换算。 */
  displayUnit: string
  dataType: string
}

export interface BachmannNumericSymbols {
  kind: BachmannNumericLogKind
  channelsVersion: number
  controllerCycleSeconds: number
  channels: BachmannNumericChannelDefinition[]
}

export interface BachmannNumericRecord {
  sourceFile: string
  byteOffset: number
  rowIndex: number
  values: Float64Array
  /** Pitch 文件中的原始 double 时间；Trip/Stats 为控制器本地 epoch 毫秒。 */
  originalTime: number
  relativeTime: number
  unixLikeSeconds?: number
  cycleOffset?: number
  controllerLocalTimestamp?: string
}

export interface BachmannNumericFile {
  kind: BachmannNumericLogKind
  sourceFile: string
  channelsVersion: number
  controllerCycleSeconds: number
  channels: BachmannNumericChannelDefinition[]
  records: BachmannNumericRecord[]
  rowBytes: number
  trailingBytes: number
  qualities: DiagnosticQuality[]
}

export interface BachmannAlarmRecord {
  sourceFile: string
  byteOffset: number
  rawIndex: number
  alarmIndex: number
  raised: boolean
  unixLikeSeconds: number
  cycleOffset: number
  /** 控制器本地时间；数值采用 Unix epoch 的字段布局，但不声明为 UTC。 */
  controllerLocalTimestamp: string
  controllerLocalMilliseconds: number
  definition: BachmannAlarmDefinition
  sequenceRole: 'first-raised' | 'coincident-first' | 'subsequent' | 'cleared'
}

export interface BachmannAlarmFile {
  sourceFile: string
  channelsVersion: number
  records: BachmannAlarmRecord[]
  trailingBytes: number
  qualities: DiagnosticQuality[]
}

export type BachmannParseErrorCode =
  | 'empty-file'
  | 'truncated'
  | 'invalid-symbols'
  | 'version-mismatch'
  | 'invalid-record'

export class BachmannParseError extends Error {
  readonly code: BachmannParseErrorCode
  readonly offset?: number

  constructor(code: BachmannParseErrorCode, message: string, offset?: number) {
    super(message)
    this.name = 'BachmannParseError'
    this.code = code
    this.offset = offset
  }
}

function decodeXmlText(value: string): string {
  return value.replace(/&#x([\da-f]+);|&#(\d+);|&(amp|lt|gt|quot|apos);/gi, (entity, hex, decimal, named) => {
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16))
    if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[named.toLowerCase()] ?? entity
  })
}

function childText(block: string, name: string): string {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))
  return match ? decodeXmlText(match[1].trim()) : ''
}

/**
 * 返回当前片段的直接子元素。状态定义内部也有名为 StateMachine 的字段，
 * 因此不能用 `<StateMachine>.*?</StateMachine>` 这类非贪婪正则截取外层节点。
 */
function directChildBlocks(xml: string, wantedName: string): string[] {
  const blocks: string[] = []
  const tags = /<\/?([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?\s*\/?>/g
  let depth = 0
  let rootName = ''
  let contentStart = 0
  for (let match = tags.exec(xml); match; match = tags.exec(xml)) {
    const token = match[0]
    const name = match[1]
    const closing = token.startsWith('</')
    const selfClosing = /\/\s*>$/.test(token)
    if (closing) {
      if (depth === 1 && rootName === wantedName && name === rootName) {
        blocks.push(xml.slice(contentStart, match.index))
      }
      depth = Math.max(0, depth - 1)
      if (depth === 0) rootName = ''
      continue
    }
    if (depth === 0) {
      rootName = name
      contentStart = tags.lastIndex
    }
    if (!selfClosing) depth += 1
    else if (depth === 0 && name === wantedName) blocks.push('')
  }
  return blocks
}

function directChildText(xml: string, name: string): string {
  const block = directChildBlocks(xml, name)[0]
  return block == null ? '' : decodeXmlText(block.trim())
}

/**
 * 只提取旧 BinaryFileConverter 的 AlarmLogParser 实际使用的字段。
 * 使用顺序扫描而非完整 DOM，可在 Web Worker 中处理 2–10 MB symbols.xml。
 */
export function parseBachmannAlarmSymbols(xml: string): BachmannAlarmSymbols {
  const channels: Array<Record<string, string>> = []
  for (const match of xml.matchAll(/<Channel(?:\s[^>]*)?>([\s\S]*?)<\/Channel>/gi)) {
    const block = match[1]
    const name = childText(block, 'Name')
    if (!name) continue
    channels.push({
      name,
      initialValue: childText(block, 'InitialValue'),
      displayName: childText(block, 'DisplayNameen_GB'),
      description: childText(block, 'Descriptionen_GB'),
      level: childText(block, 'AlarmLevel'),
      reset: childText(block, 'AlarmReset'),
      category: childText(block, 'AlarmCategory'),
    })
  }
  const cycleText = channels.find((channel) => channel.name === 'P_ControllerCycleTime')?.initialValue
  const versionText = channels.find((channel) => channel.name === 'P_ChannelsVersionNumber')?.initialValue
  const controllerCycleSeconds = Number(cycleText)
  const channelsVersion = Number(versionText)
  if (!Number.isFinite(controllerCycleSeconds) || controllerCycleSeconds <= 0) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 缺少有效的 P_ControllerCycleTime。')
  }
  if (!Number.isInteger(channelsVersion) || channelsVersion < 0 || channelsVersion > 0xffff_ffff) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 缺少有效的 P_ChannelsVersionNumber。')
  }
  // 与旧转换器 XPath contains(Name,'A_') 保持顺序和选择语义一致。
  const alarms = channels.filter((channel) => channel.name.includes('A_')).map((channel, index) => ({
    index: index + 1,
    name: channel.name,
    displayName: channel.displayName || channel.description || channel.name,
    description: channel.description,
    level: channel.level,
    reset: channel.reset,
    category: channel.category,
  }))
  if (!alarms.length) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 中没有可供 Alarm 日志映射的 A_ 通道。')
  }
  return { channelsVersion, controllerCycleSeconds, alarms }
}

function commonSymbols(xml: string): { channelsVersion: number; controllerCycleSeconds: number } {
  const cycleBlock = [...xml.matchAll(/<Channel(?:\s[^>]*)?>([\s\S]*?)<\/Channel>/gi)]
    .map((match) => match[1])
  const channel = (name: string) => cycleBlock.find((block) => childText(block, 'Name') === name)
  const controllerCycleSeconds = Number(childText(channel('P_ControllerCycleTime') || '', 'InitialValue'))
  const channelsVersion = Number(childText(channel('P_ChannelsVersionNumber') || '', 'InitialValue'))
  if (!Number.isFinite(controllerCycleSeconds) || controllerCycleSeconds <= 0) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 缺少有效的 P_ControllerCycleTime。')
  }
  if (!Number.isInteger(channelsVersion) || channelsVersion < 0 || channelsVersion > 0xffff_ffff) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 缺少有效的 P_ChannelsVersionNumber。')
  }
  return { channelsVersion, controllerCycleSeconds }
}

interface NumericSourceChannel {
  name: string
  loggingConfig: string
  unit: string
  displayUnit: string
  dataType: string
}

function numericSourceChannels(xml: string): NumericSourceChannel[] {
  return [...xml.matchAll(/<Channel(?:\s[^>]*)?>([\s\S]*?)<\/Channel>/gi)].map((match) => ({
    name: childText(match[1], 'Name'),
    loggingConfig: childText(match[1], 'LoggingConfig'),
    unit: childText(match[1], 'Units'),
    displayUnit: childText(match[1], 'DisplayUnits'),
    dataType: childText(match[1], 'DataType'),
  })).filter((channel) => channel.name)
}

/** 按旧 BinaryFileConverter 的文档顺序和 contains 语义生成数值日志列。 */
export function parseBachmannNumericSymbols(
  xml: string,
  kind: BachmannNumericLogKind,
): BachmannNumericSymbols {
  const common = commonSymbols(xml)
  const source = numericSourceChannels(xml)
  const channels: BachmannNumericChannelDefinition[] = []
  const add = (
    channel: NumericSourceChannel,
    name: string,
    statistic?: BachmannNumericChannelDefinition['statistic'],
  ) => channels.push({
    index: channels.length,
    name,
    sourceName: channel.name,
    statistic,
    unit: channel.unit,
    displayUnit: channel.displayUnit,
    dataType: channel.dataType,
  })
  if (kind === 'pitch' || kind === 'trip') {
    const marker = kind === 'pitch' ? 'P' : 'T'
    for (const channel of source) {
      if (channel.loggingConfig.includes(marker)) add(channel, channel.name)
    }
  } else {
    for (const channel of source) {
      const config = channel.loggingConfig
      if (!config) continue
      if (config.includes('R')) add(channel, `${channel.name}_Raw_Sample`, 'raw-sample')
      if (config.includes('M')) {
        add(channel, `${channel.name}_Minimum`, 'minimum')
        add(channel, `${channel.name}_Maximum`, 'maximum')
      }
      if (config.includes('S')) add(channel, `${channel.name}_Sum`, 'sum')
      if (config.includes('D')) add(channel, `${channel.name}_Std_Deviation`, 'std-deviation')
      if (config.includes('A')) add(channel, `${channel.name}_Average`, 'average')
    }
  }
  if (!channels.length) {
    throw new BachmannParseError('invalid-symbols', `symbols.xml 中没有 ${kind} 日志通道。`)
  }
  return { kind, ...common, channels }
}

/** 与旧转换器 XPath 顺序一致：StateMachine 文档顺序，内部状态按 Category/State 文档顺序。 */
export function parseBachmannStateSymbols(xml: string): BachmannStateSymbols {
  const common = commonSymbols(xml)
  const controllerBlock = directChildBlocks(xml, 'Controller').at(-1) || directChildBlocks(xml, 'Controller')[0]
  const stateMachinesBlock = controllerBlock && directChildBlocks(controllerBlock, 'StateMachines')[0]
  if (!stateMachinesBlock) {
    throw new BachmannParseError('invalid-symbols', 'symbols.xml 中没有 StateMachines。')
  }
  const machines = directChildBlocks(stateMachinesBlock, 'StateMachine')
    .map((block, index) => {
      const name = directChildText(block, 'Name')
      const states = directChildBlocks(block, 'Category')
        .flatMap((category) => directChildBlocks(category, 'State'))
        .map((state) => directChildText(state, 'Name'))
      if (!name || !states.length) {
        throw new BachmannParseError('invalid-symbols', `第 ${index + 1} 个状态机缺少名称或状态定义。`)
      }
      return { index, name, channelName: `S_${name}State`, states }
    })
  if (!machines.length) throw new BachmannParseError('invalid-symbols', 'symbols.xml 中没有可用的状态机。')
  return { ...common, machines }
}

function ensure(view: DataView, offset: number, length: number, label: string) {
  if (offset < 0 || offset + length > view.byteLength) {
    throw new BachmannParseError('truncated', `Alarm 文件在${label}处截断（偏移 ${offset}）。`, offset)
  }
}

function controllerTimestamp(milliseconds: number): string {
  const date = new Date(milliseconds)
  if (Number.isNaN(date.getTime())) {
    throw new BachmannParseError('invalid-record', 'Alarm 记录包含无法表示的控制器时间。')
  }
  return date.toISOString().slice(0, 23)
}

export function parseBachmannAlarmFile(
  bytes: ArrayBuffer | Uint8Array,
  sourceFile: string,
  symbols: BachmannAlarmSymbols,
): BachmannAlarmFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength === 0) throw new BachmannParseError('empty-file', 'Alarm 文件为空。')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  ensure(view, 0, 4, '版本头')
  const channelsVersion = view.getUint32(0, true)
  if (channelsVersion !== symbols.channelsVersion) {
    throw new BachmannParseError(
      'version-mismatch',
      `Alarm 文件的通道版本为 ${channelsVersion}，但 symbols.xml 为 ${symbols.channelsVersion}；已拒绝错误映射。`,
      0,
    )
  }
  const payloadBytes = data.byteLength - 4
  const recordCount = Math.floor(payloadBytes / 16)
  const trailingBytes = payloadBytes % 16
  const qualities: DiagnosticQuality[] = []
  if (trailingBytes) {
    const tailOffset = 4 + recordCount * 16
    const tail = data.subarray(tailOffset)
    if (tail.some((byte) => byte !== 0)) {
      throw new BachmannParseError(
        'truncated',
        `Alarm 文件末尾有 ${trailingBytes} 字节非零残片，无法确认最后一条记录是否完整。`,
        tailOffset,
      )
    }
    qualities.push({
      code: 'valid',
      severity: 'info',
      message: `文件末尾 ${trailingBytes} 字节为环形文件零填充，已保留边界并忽略。`,
    })
  }
  const records: BachmannAlarmRecord[] = []
  let previousMilliseconds = Number.NEGATIVE_INFINITY
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const offset = 4 + recordIndex * 16
    const rawIndex = view.getInt32(offset, true)
    const alarmIndex = Math.abs(rawIndex)
    if (rawIndex === 0 || alarmIndex > symbols.alarms.length) {
      throw new BachmannParseError(
        'invalid-record',
        `Alarm 记录索引 ${rawIndex} 不在 symbols 的 1–${symbols.alarms.length} 范围内。`,
        offset,
      )
    }
    const rawSeconds = view.getBigUint64(offset + 4, true)
    if (rawSeconds > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new BachmannParseError('invalid-record', 'Alarm 记录秒数超出安全整数范围。', offset + 4)
    }
    const unixLikeSeconds = Number(rawSeconds)
    const cycleOffset = view.getInt32(offset + 12, true)
    const controllerLocalMilliseconds = unixLikeSeconds * 1000 + cycleOffset * symbols.controllerCycleSeconds * 1000
    if (!Number.isFinite(controllerLocalMilliseconds)) {
      throw new BachmannParseError('invalid-record', 'Alarm 记录时间计算溢出。', offset + 4)
    }
    if (controllerLocalMilliseconds < previousMilliseconds) {
      qualities.push({
        code: 'time-conflict',
        severity: 'warning',
        message: `记录偏移 ${offset} 的时间早于上一条；已保留原顺序，未静默重排。`,
      })
    }
    previousMilliseconds = controllerLocalMilliseconds
    records.push({
      sourceFile,
      byteOffset: offset,
      rawIndex,
      alarmIndex,
      raised: rawIndex > 0,
      unixLikeSeconds,
      cycleOffset,
      controllerLocalTimestamp: controllerTimestamp(controllerLocalMilliseconds),
      controllerLocalMilliseconds,
      definition: symbols.alarms[alarmIndex - 1],
      sequenceRole: rawIndex > 0 ? 'subsequent' : 'cleared',
    })
  }
  const firstRaisedTime = records.find((record) => record.raised)?.controllerLocalMilliseconds
  if (firstRaisedTime != null) {
    let firstAtTime = true
    for (const record of records) {
      if (!record.raised || record.controllerLocalMilliseconds !== firstRaisedTime) continue
      record.sequenceRole = firstAtTime ? 'first-raised' : 'coincident-first'
      firstAtTime = false
    }
  }
  return { sourceFile, channelsVersion, records, trailingBytes, qualities }
}

export function parseBachmannStateFile(
  bytes: ArrayBuffer | Uint8Array,
  sourceFile: string,
  symbols: BachmannStateSymbols,
): BachmannStateFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength === 0) throw new BachmannParseError('empty-file', 'State 文件为空。')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  ensure(view, 0, 4, '版本头')
  const channelsVersion = view.getUint32(0, true)
  if (channelsVersion !== symbols.channelsVersion) {
    throw new BachmannParseError(
      'version-mismatch',
      `State 文件的通道版本为 ${channelsVersion}，但 symbols.xml 为 ${symbols.channelsVersion}；已拒绝错误映射。`,
      0,
    )
  }
  const payloadBytes = data.byteLength - 4
  const recordCount = Math.floor(payloadBytes / 20)
  const trailingBytes = payloadBytes % 20
  const qualities: DiagnosticQuality[] = []
  if (trailingBytes) {
    const tailOffset = 4 + recordCount * 20
    if (data.subarray(tailOffset).some((byte) => byte !== 0)) {
      throw new BachmannParseError('truncated', `State 文件末尾有 ${trailingBytes} 字节非零残片。`, tailOffset)
    }
    qualities.push({
      code: 'valid', severity: 'info',
      message: `文件末尾 ${trailingBytes} 字节为环形文件零填充，已保留边界并忽略。`,
    })
  }
  const records: BachmannStateRecord[] = []
  let previousMilliseconds = Number.NEGATIVE_INFINITY
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const offset = 4 + recordIndex * 20
    const machineIndex = view.getInt32(offset, true)
    const stateIndex = view.getInt32(offset + 4, true)
    const machine = symbols.machines[machineIndex]
    if (!machine) {
      throw new BachmannParseError('invalid-record', `状态机索引 ${machineIndex} 超出 symbols 范围。`, offset)
    }
    const stateName = machine.states[stateIndex]
    if (stateName == null) {
      throw new BachmannParseError(
        'invalid-record',
        `${machine.name} 的状态索引 ${stateIndex} 超出 0–${machine.states.length - 1} 范围。`,
        offset + 4,
      )
    }
    const rawSeconds = view.getBigInt64(offset + 8, true)
    if (rawSeconds < 0n || rawSeconds > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new BachmannParseError('invalid-record', 'State 记录秒数超出安全范围。', offset + 8)
    }
    const unixLikeSeconds = Number(rawSeconds)
    const cycleOffset = view.getInt32(offset + 16, true)
    const controllerLocalMilliseconds = unixLikeSeconds * 1000 + cycleOffset * symbols.controllerCycleSeconds * 1000
    if (controllerLocalMilliseconds < previousMilliseconds) {
      qualities.push({
        code: 'time-conflict', severity: 'warning',
        message: `记录偏移 ${offset} 的时间早于上一条；已保留原顺序，未静默重排。`,
      })
    }
    previousMilliseconds = controllerLocalMilliseconds
    records.push({
      sourceFile,
      byteOffset: offset,
      machineIndex,
      stateIndex,
      unixLikeSeconds,
      cycleOffset,
      controllerLocalTimestamp: controllerTimestamp(controllerLocalMilliseconds),
      controllerLocalMilliseconds,
      machine,
      stateName,
      displayStateName: stateName.startsWith(machine.name)
        ? stateName.slice(machine.name.length)
        : stateName,
    })
  }
  const rows: BachmannStateRow[] = []
  for (const record of records) {
    let row = rows[rows.length - 1]
    if (!row || row.controllerLocalMilliseconds !== record.controllerLocalMilliseconds) {
      row = {
        controllerLocalTimestamp: record.controllerLocalTimestamp,
        controllerLocalMilliseconds: record.controllerLocalMilliseconds,
        changes: [],
        records: [],
      }
      rows.push(row)
    }
    row.changes.push({
      machineIndex: record.machineIndex,
      machineName: record.machine.name,
      stateIndex: record.stateIndex,
      stateName: record.stateName,
    })
    row.records.push(record)
  }
  return { sourceFile, channelsVersion, records, rows, trailingBytes, qualities }
}

export function parseBachmannNumericFile(
  bytes: ArrayBuffer | Uint8Array,
  sourceFile: string,
  symbols: BachmannNumericSymbols,
): BachmannNumericFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength === 0) throw new BachmannParseError('empty-file', `${symbols.kind} 文件为空。`)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  ensure(view, 0, 4, '版本头')
  const channelsVersion = view.getUint32(0, true)
  if (channelsVersion !== symbols.channelsVersion) {
    throw new BachmannParseError(
      'version-mismatch',
      `${symbols.kind} 文件的通道版本为 ${channelsVersion}，但 symbols.xml 为 ${symbols.channelsVersion}；已拒绝错误映射。`,
      0,
    )
  }
  const rowBytes = symbols.kind === 'pitch'
    ? (symbols.channels.length + 1) * 8
    : symbols.channels.length * 4 + 12
  const payloadBytes = data.byteLength - 4
  const recordCount = Math.floor(payloadBytes / rowBytes)
  const trailingBytes = payloadBytes % rowBytes
  const qualities: DiagnosticQuality[] = []
  if (trailingBytes) {
    const tailOffset = 4 + recordCount * rowBytes
    if (data.subarray(tailOffset).some((byte) => byte !== 0)) {
      throw new BachmannParseError(
        'truncated',
        `${symbols.kind} 文件末尾有 ${trailingBytes} 字节非零残片，无法确认最后一行是否完整。`,
        tailOffset,
      )
    }
    qualities.push({
      code: 'valid', severity: 'info',
      message: `文件末尾 ${trailingBytes} 字节为固定容量日志零填充，已保留边界并忽略。`,
    })
  }
  const records: BachmannNumericRecord[] = []
  let firstTime: number | undefined
  let previousTime = Number.NEGATIVE_INFINITY
  for (let rowIndex = 0; rowIndex < recordCount; rowIndex += 1) {
    const byteOffset = 4 + rowIndex * rowBytes
    const values = new Float64Array(symbols.channels.length)
    let originalTime: number
    let unixLikeSeconds: number | undefined
    let cycleOffset: number | undefined
    let controllerLocalTimestamp: string | undefined
    if (symbols.kind === 'pitch') {
      originalTime = view.getFloat64(byteOffset, true)
      for (let channel = 0; channel < values.length; channel += 1) {
        values[channel] = view.getFloat64(byteOffset + 8 + channel * 8, true)
      }
    } else {
      for (let channel = 0; channel < values.length; channel += 1) {
        values[channel] = view.getFloat32(byteOffset + channel * 4, true)
      }
      const timeOffset = byteOffset + values.length * 4
      const rawSeconds = view.getBigUint64(timeOffset, true)
      if (rawSeconds > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new BachmannParseError('invalid-record', `${symbols.kind} 记录秒数超出安全范围。`, timeOffset)
      }
      unixLikeSeconds = Number(rawSeconds)
      cycleOffset = view.getInt32(timeOffset + 8, true)
      originalTime = unixLikeSeconds * 1000 + cycleOffset * symbols.controllerCycleSeconds * 1000
      controllerLocalTimestamp = controllerTimestamp(originalTime)
    }
    if (!Number.isFinite(originalTime) || values.some((value) => !Number.isFinite(value))) {
      throw new BachmannParseError('invalid-record', `${symbols.kind} 第 ${rowIndex + 1} 行包含非有限数值。`, byteOffset)
    }
    firstTime ??= originalTime
    if (originalTime < previousTime) {
      qualities.push({
        code: 'time-conflict', severity: 'warning',
        message: `第 ${rowIndex + 1} 行时间早于上一行；已保留文件原顺序，未静默重排。`,
      })
    }
    previousTime = originalTime
    records.push({
      sourceFile,
      byteOffset,
      rowIndex,
      values,
      originalTime,
      relativeTime: originalTime - firstTime,
      unixLikeSeconds,
      cycleOffset,
      controllerLocalTimestamp,
    })
  }
  if (symbols.kind === 'pitch' && records.length > 1 && records.every((record) => record.originalTime === records[0].originalTime)) {
    qualities.push({
      code: 'invalid-timestamp',
      severity: 'warning',
      message: `Pitch 文件的 ${records.length} 行原始时间全部为 ${records[0].originalTime}；无法据此恢复行间采样时间，文件名时间仅作为文件级线索。`,
    })
  }
  return {
    kind: symbols.kind,
    sourceFile,
    channelsVersion,
    controllerCycleSeconds: symbols.controllerCycleSeconds,
    channels: symbols.channels,
    records,
    rowBytes,
    trailingBytes,
    qualities,
  }
}

export function bachmannNumericTsv(file: BachmannNumericFile): string {
  return bachmannNumericFilesTsv([file])
}

function dotNetNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (value === 0) return '0'
  return Number.parseFloat(value.toPrecision(15)).toString()
}

function html(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] || character)
}

function oldLocalTime(timestamp: string): string {
  return timestamp.replace('T', ' ').replace(/-/g, '/')
}

/** 旧 TextFormatter 兼容格式；多文件共用第一条绝对时间作为秒级原点。 */
export function bachmannNumericFilesTsv(files: BachmannNumericFile[]): string {
  const first = files[0]
  if (!first) return ''
  if (files.some((file) => file.kind !== first.kind)) {
    throw new BachmannParseError('invalid-record', '不能把不同类型的数值日志导出到同一个兼容文本。')
  }
  const lines = [['Time', ...first.channels.map((channel) => channel.name), ''].join('\t')]
  const originRecord = first.kind === 'pitch'
    ? undefined
    : files.flatMap((file) => file.records).find((record) => record.controllerLocalTimestamp)
  const absoluteOriginSeconds = originRecord?.unixLikeSeconds == null
    ? undefined
    : originRecord.unixLikeSeconds + (originRecord.cycleOffset || 0) * first.controllerCycleSeconds
  for (const file of files) {
    if (file.channels.length !== first.channels.length || file.channels.some((channel, index) => channel.name !== first.channels[index].name)) {
      throw new BachmannParseError('invalid-record', '数值日志的通道定义不一致，已拒绝合并导出。')
    }
    for (const record of file.records) {
      const time = first.kind === 'pitch'
        ? record.originalTime
        : absoluteOriginSeconds == null || record.unixLikeSeconds == null
          ? record.relativeTime / 1000
          : record.unixLikeSeconds + (record.cycleOffset || 0) * file.controllerCycleSeconds - absoluteOriginSeconds
      lines.push([dotNetNumber(time), ...[...record.values].map(dotNetNumber), ''].join('\t'))
    }
  }
  return `${lines.join('\r\n')}\r\n`
}

const ALARM_LEVEL_COLOR: Record<string, string> = {
  RE: 'red', RET: '#FF0080', RF: 'OrangeRed', RP: 'OrangeRed', RG: 'Magenta',
  RI: 'Pink', RL: 'LimeGreen', RN: 'yellow', RW: 'Cyan',
}

/** BinaryFileConverter Alarm HTML 的安全兼容格式。 */
export function bachmannAlarmHtml(files: BachmannAlarmFile[]): string {
  const lines = [
    '<html>',
    '<div align="center">',
    '<h1>Alarm Log</h1>',
    '<i>Red  = raised, Green = cleared, Timezone = Controller Local Time</i>',
    '<table border="1" cellspacing="0" cellpadding="2">',
    '<tr bgcolor="lightblue" align="center"><td><b>Time</b></td><td><b>State</b></td><td><b>Level</b></td><td><b>Reset</b></td><td><b>Channel</b></td></tr>',
  ]
  for (const file of files) {
    for (const record of file.records) {
      const color = record.raised ? ALARM_LEVEL_COLOR[record.definition.level] || 'white' : 'white'
      const state = record.raised ? 'ON' : 'OFF'
      lines.push(`<tr><td bgcolor="black" style="color:${color}">${oldLocalTime(record.controllerLocalTimestamp)}</td><td bgcolor ="black" style="font-weight:bold;color:${color};text-align:center">${state}</td><td bgcolor ="black" style="color:${color};font-weight:bold;text-align:center">${html(record.definition.level)}</td><td bgcolor ="black" style="color:${color};font-weight:bold;text-align:center">${html(record.definition.reset)}</td><td bgcolor ="black" style="color:${color};font-weight:bold">${html(record.definition.displayName)}</td></tr>`)
    }
  }
  lines.push('</table>', '</div>', '</html>')
  return `${lines.join('\r\n')}\r\n`
}

/** BinaryFileConverter State HTML 兼容格式，保留各文件分段顺序。 */
export function bachmannStateHtml(files: BachmannStateFile[]): string {
  const machines = [...new Map(files.flatMap((file) => file.records)
    .map((record) => [record.machine.index, record.machine] as const)).values()]
    .sort((left, right) => left.index - right.index)
  const lines = [
    '<html>',
    '<head><style type="text/css"> table { background-color: white; } th { background-color: lightblue; text-align: center; } td { background-color: black; color: yellow; }</style></head>',
    '<body>',
    '<div align="center">',
    '<h1>State Log</h1>',
    '<i>Timezone = Controller Local Time</i>',
    '<table>',
    '<tr class="heading"><th><b>Time</b></th>',
    ...machines.map((machine) => `<th>${html(machine.name)}</th>`),
    '</tr>',
  ]
  for (const file of files) {
    for (const row of file.rows) {
      const stateByMachine = new Map(row.records.map((record) => [record.machineIndex, record.displayStateName]))
      lines.push(`<tr><td class="body">${oldLocalTime(row.controllerLocalTimestamp)}</td>${machines.map((machine) => `<td class="body">${html(stateByMachine.get(machine.index) || '')}</td>`).join('')}</tr>`)
    }
  }
  lines.push('</table></div></body></html>')
  return `${lines.join('\r\n')}\r\n`
}
