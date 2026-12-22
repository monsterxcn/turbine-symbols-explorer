/**
 * 龙源变频器故障录波（Observer .flt，格式标记 100）解析。
 * 解码规则与 codex/evidence-diagnostics 分支的 src/diagnostics/observer.ts（docs/observer-format.md）一致：
 *
 *   uint32 格式标记 = 100
 *   ASCII 设备 ID，NUL 结尾、不超过 32 字节，必须形如 afe_v2.0 / inu_v3.20（不认识的设备不猜测布局）
 *   uint16 头部标记（v2.0 为 16、v3.x 为 32；只记录，不代表数据位宽）
 *   uint32 × 12：故障代码、年月日时分秒、采样点数、采样分频、触发点、通道数、保留
 *   uint16 × 通道数：各通道字地址
 *   采样区：按通道连续存放，每通道 点数 × 4 字节（小端 32 位槽）；其后允许有尾部填充（v2.0 固定 3200 字节）
 *
 * 每个 4 字节槽按 .dev 声明的类型取原始值：float → float32；unsigned / bit → uint32；
 * signed → 有 Q 格式（qbit > 0）或高 16 位为 0 时取低 16 位 int16（v2.0 固件写 16 位有符号量时不做符号扩展），
 * 否则 int32；没有定义 → uint32。工程值：bit 取第 qbit 位，float 原样，其余除以 2^qbit。
 *
 * 触发点与参考实现不同：参考实现把头部“触发点”字段当作故障后采样点数（触发点 = 点数 − 该值），
 * 但现场 1280 个样本里，状态通道几乎都在“该字段值”之后的第一个点跳变（如 800 点、字段 200 时在第 201 点），
 * 所以这里按字段值本身作为触发点位置（触发前的采样点数）。
 */
import { definitionsByAddress, type DeviceDefinition, type DeviceItem } from './devices'

export type ConverterSide = 'afe' | 'inu'

export interface FltChannel {
  index: number
  /** .dev 类型为 bit 的通道是 0/1 开关量，按阶梯显示 */
  kind: 'analog' | 'digital'
  address: number
  /** .dev 中的英文变量名（未匹配到定义时为空） */
  name: string
  /** .dev 中的中文说明 */
  hint: string
  /** 显示名：说明 > 变量名 > 0xXXXX */
  label: string
  unit: string
  /** .dev 中声明的类型（signed / unsigned / float / bit） */
  declaredType?: string
  /** 槽内原始值（按声明类型取出，未做 Q 格式换算） */
  raw: Float64Array
  /** 工程值；没有定义时与原始值相同 */
  samples: Float64Array
}

export interface FltTimestamp {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/** 录波头部（不含采样数据）；文件列表只读取文件开头即可得到 */
export interface FltHeader {
  /** 设备 ID（小写），如 inu_v2.0 */
  device: string
  side: ConverterSide
  /** 设备 ID 中的 .dev 修订号，如 2.0 / 3.20 */
  revision: string
  /** 设备 ID 之后的 uint16 头部标记 */
  formatMarker: number
  code: number
  timestamp: FltTimestamp
  points: number
  /** 头部“采样分频”字段：采样周期 = .dev 的 cycle × 分频 */
  sampleDivider: number
  /** 触发点位置（触发前的采样点数，见文件头注释） */
  triggerIndex: number
  channelCount: number
  /** 各通道字地址 */
  addresses: number[]
  /** 采样区起点 */
  dataStart: number
}

export interface FltRecord extends Omit<FltHeader, 'dataStart'> {
  /** 采样周期（毫秒）= .dev 的 cycle（默认 500 µs）× 采样分频 */
  samplePeriodMs: number
  /** 采样区之后被忽略的尾部字节 */
  trailingBytes: number
  /** 提供了设备定义、但定义里没有（或无法唯一确定）的通道地址；这些通道显示原始值 */
  unmapped: number[]
  channels: FltChannel[]
}

export class FltFormatError extends Error {}

const FORMAT = 100
const DEVICE_ID = /^(afe|inu)_v(\d+\.\d+)$/
const DEVICE_ID_MAX_BYTES = 32
/** .dev 未声明 cycle 时的控制周期（现有四种型号的 .dev 均为 500 µs） */
const DEFAULT_CYCLE_US = 500

export const sideOfDevice = (device: string): ConverterSide =>
  device.toLowerCase().startsWith('inu') ? 'inu' : 'afe'

export const formatFaultCode = (code: number) => `0x${code.toString(16).toUpperCase().padStart(4, '0')}`

export const formatTimestamp = (t: FltTimestamp) =>
  `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')} ` +
  `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}:${String(t.second).padStart(2, '0')}`

export const formatAddress = (address: number) => `0x${address.toString(16).toUpperCase().padStart(4, '0')}`

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function validDate(t: FltTimestamp): boolean {
  if (t.year < 2000 || t.year > 2200 || t.month < 1 || t.month > 12) return false
  if (t.hour > 23 || t.minute > 59 || t.second > 59 || t.day < 1) return false
  const leap = (t.year % 4 === 0 && t.year % 100 !== 0) || t.year % 400 === 0
  return t.day <= (t.month === 2 && leap ? 29 : DAYS_IN_MONTH[t.month - 1])
}

function need(bytes: Uint8Array, offset: number, length: number, label: string) {
  if (offset + length > bytes.length) throw new Error(`文件在${label}处截断`)
}

/** 文件列表只读取文件开头这么多字节来解析头部（设备 ID ≤ 32 字节、通道 ≤ 256 个，头部最多约 600 字节） */
export const FLT_HEADER_PROBE_BYTES = 1024

function readHeader(bytes: Uint8Array, view: DataView): FltHeader {
  if (bytes.length === 0) throw new Error('文件为空')
  need(bytes, 0, 4, '格式标记')
  if (view.getUint32(0, true) !== FORMAT) throw new Error(`格式标记不是 ${FORMAT}`)
  const limit = Math.min(bytes.length, 4 + DEVICE_ID_MAX_BYTES)
  let end = 4
  while (end < limit && bytes[end] !== 0) end++
  if (end === limit) throw new Error('设备 ID 缺少结束符')
  const rawId = String.fromCharCode(...bytes.subarray(4, end))
  const device = rawId.toLowerCase()
  const match = DEVICE_ID.exec(device)
  if (!match) throw new Error(`不认识的设备 ID“${rawId}”，不猜测其数据布局`)

  let cursor = end + 1
  need(bytes, cursor, 2 + 12 * 4, '文件头')
  const formatMarker = view.getUint16(cursor, true)
  cursor += 2
  const fields: number[] = []
  for (let i = 0; i < 12; i++, cursor += 4) fields.push(view.getUint32(cursor, true))
  // 第 12 个字段为保留字段
  const [code, year, month, day, hour, minute, second, points, sampleDivider, triggerIndex, channelCount] = fields
  const timestamp = { year, month, day, hour, minute, second }
  if (!validDate(timestamp)) throw new Error('录波时间无效')
  if (points < 1 || points > 10_000_000) throw new Error(`采样点数 ${points} 超出范围`)
  if (sampleDivider < 1 || sampleDivider > 1_000_000) throw new Error(`采样分频 ${sampleDivider} 超出范围`)
  if (channelCount < 1 || channelCount > 256) throw new Error(`通道数 ${channelCount} 超出范围`)
  if (triggerIndex > points) throw new Error('触发点超出采样点数')

  need(bytes, cursor, channelCount * 2, '通道地址')
  const addresses: number[] = []
  for (let i = 0; i < channelCount; i++) addresses.push(view.getUint16(cursor + i * 2, true))
  return {
    device,
    side: match[1] as ConverterSide,
    revision: match[2],
    formatMarker,
    code,
    timestamp,
    points,
    sampleDivider,
    triggerIndex,
    channelCount,
    addresses,
    dataStart: cursor + channelCount * 2,
  }
}

const dataBytes = (header: FltHeader) => header.points * header.channelCount * 4

/**
 * 只解析头部（可传入文件开头的一段字节），用于文件列表；
 * 给出文件总大小时同时检查采样区是否完整，否则留到 parseFlt 时检查。
 */
export function readFltHeader(buffer: ArrayBuffer, name = 'record', fileSize?: number): FltHeader {
  try {
    const header = readHeader(new Uint8Array(buffer), new DataView(buffer))
    if (fileSize !== undefined && header.dataStart + dataBytes(header) > fileSize) throw new Error('录波数据不完整')
    return header
  } catch (error) {
    throw new FltFormatError(`${name} 的故障录波格式无法读取`, { cause: error })
  }
}

function rawValue(view: DataView, offset: number, item: DeviceItem | undefined): number {
  switch (item?.type) {
    case 'float':
      return view.getFloat32(offset, true)
    case 'signed':
      return item.qbit > 0 || view.getUint16(offset + 2, true) === 0 ? view.getInt16(offset, true) : view.getInt32(offset, true)
    default:
      // unsigned、bit 与没有定义的通道
      return view.getUint32(offset, true)
  }
}

function engineeringValue(raw: number, item: DeviceItem | undefined): number {
  if (!item || item.type === 'float') return raw
  if (item.type === 'bit') return (raw >>> item.qbit) & 1
  return item.qbit ? raw / 2 ** item.qbit : raw
}

/**
 * 解析一条故障录波。提供对应设备 ID 的 .dev 定义时按其类型、Q 格式换算并给出中文通道名，
 * 否则按 uint32 原始值显示、以地址命名。选择哪份 .dev 由调用方按型号与设备 ID 决定。
 */
export function parseFlt(buffer: ArrayBuffer, definition?: DeviceDefinition | null, name = 'record'): FltRecord {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  let header: FltHeader
  try {
    header = readHeader(bytes, view)
    if (header.dataStart + dataBytes(header) > bytes.length) throw new Error('录波数据不完整')
  } catch (error) {
    throw new FltFormatError(`${name} 的故障录波格式无法读取`, { cause: error })
  }

  const { points, addresses, dataStart, ...summary } = header
  const byAddress = definitionsByAddress(definition)
  const channels = addresses.map((address, index): FltChannel => {
    const item = byAddress.get(address)
    const raw = new Float64Array(points)
    const samples = new Float64Array(points)
    const base = dataStart + index * points * 4
    for (let i = 0; i < points; i++) {
      raw[i] = rawValue(view, base + i * 4, item)
      samples[i] = engineeringValue(raw[i], item)
    }
    return {
      index,
      kind: item?.type === 'bit' ? 'digital' : 'analog',
      address,
      name: item?.name ?? '',
      hint: item?.hint ?? '',
      label: item?.hint || item?.name || formatAddress(address),
      unit: item?.unit ?? '',
      declaredType: item?.type,
      raw,
      samples,
    }
  })

  const cycle = Number(definition?.metadata.cycle)
  const cycleUs = Number.isFinite(cycle) && cycle > 0 ? cycle : DEFAULT_CYCLE_US
  return {
    ...summary,
    points,
    addresses,
    samplePeriodMs: (cycleUs * header.sampleDivider) / 1000,
    trailingBytes: bytes.length - dataStart - dataBytes(header),
    unmapped: definition ? addresses.filter((address) => !byAddress.has(address)) : [],
    channels,
  }
}

export interface FltFileName {
  station?: string
  /** 文件名中的设备号：现场 2 = 机侧（inu），3 = 网侧（afe） */
  deviceId?: number
  code?: number
}

/** 解析 SD 卡里的录波文件名，如 “BZ01 3 2026-08-28#16#54#19 0X0001.flt” */
export function parseFltFileName(fileName: string): FltFileName {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.flt$/i, '')
  const match = /^(\S+)\s+(\d+)\s+.*?\s(0x[0-9a-f]+)$/i.exec(base)
  if (!match) return {}
  return { station: match[1], deviceId: Number(match[2]), code: Number.parseInt(match[3].slice(2), 16) }
}
