/**
 * 龙源变频器故障录波（FLT v100）解析。
 * 移植自 observer-native/observer_data.py 的 load_fault_bytes，数值逐点与原实现一致。
 *
 * 文件结构（小端，除注明外）：
 *   uint32 版本 = 100
 *   GB18030 设备名，以 NUL 结尾（如 afe_v3.15 / inu_v2.0）
 *   <H12I：位宽(16/32)、故障代码、年月日时分秒、点数、采样分频、触发点、模拟量数、数字量数
 *   uint16 × (模拟量数 + 2 × 数字量数)：全部通道地址，随后为各数字量的位号
 *   采样区：每通道 点数 × 4 字节；若有数字量，其后再跟 点数 个 uint32 数字量字
 */
import { faultDefinitions, digitalKey, type DeviceDefinition, type DeviceItem } from './devices'

export type ConverterSide = 'afe' | 'inu'

export interface FltChannel {
  index: number
  kind: 'analog' | 'digital'
  address: number
  /** 数字量在描述区中的位号 */
  bit?: number
  /** .dev 中的英文变量名（未匹配到定义时为空） */
  name: string
  /** .dev 中的中文说明 */
  hint: string
  /** 显示名：说明 > 变量名 > 0xXXXX(.位) */
  label: string
  unit: string
  /** .dev 中声明的类型（signed / unsigned / float / bit） */
  declaredType?: string
  /** 模拟量的实际解码方式（32 位 float 通道在数据异常时会回退为 int32） */
  decoding?: 'float32' | 'int32' | 'int16'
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

export interface FltRecord extends Omit<FltHeader, 'descriptorStart' | 'sampleStart'> {
  channels: FltChannel[]
}

export class FltFormatError extends Error {}

const HEADER_FIELDS = 13 // <H12I
const HEADER_SIZE = 2 + 12 * 4

export const sideOfDevice = (device: string): ConverterSide =>
  device.toLowerCase().startsWith('inu') ? 'inu' : 'afe'

export const formatFaultCode = (code: number) => `0x${code.toString(16).toUpperCase().padStart(4, '0')}`

export const formatTimestamp = (t: FltTimestamp) =>
  `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')} ` +
  `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}:${String(t.second).padStart(2, '0')}`

const hex4 = (value: number) => value.toString(16).toUpperCase().padStart(4, '0')

/** NUL 结尾的 GB18030 字符串；空串或含不可打印字符视为无效（同 Python str.isprintable） */
function readDeviceString(bytes: Uint8Array, start: number): [string, number] {
  const end = bytes.indexOf(0, start)
  if (end < 0) throw new Error('设备名未结束')
  const value = new TextDecoder('gb18030', { fatal: true }).decode(bytes.subarray(start, end))
  if (!value || /[\p{C}\p{Zl}\p{Zp}]/u.test(value) || /\p{Zs}/u.test(value.replaceAll(' ', ''))) {
    throw new Error('通道名称无效')
  }
  return [value, end + 1]
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** 与 Python datetime 构造的校验范围一致 */
function validDate(t: FltTimestamp): boolean {
  if (t.year < 1 || t.year > 9999 || t.month < 1 || t.month > 12) return false
  if (t.hour > 23 || t.minute > 59 || t.second > 59 || t.day < 1) return false
  const leap = (t.year % 4 === 0 && t.year % 100 !== 0) || t.year % 400 === 0
  return t.day <= (t.month === 2 && leap ? 29 : DAYS_IN_MONTH[t.month - 1])
}

function decodeAnalog(
  view: DataView,
  start: number,
  points: number,
  width: 16 | 32,
  definition: DeviceItem | undefined,
): { samples: Float64Array; decoding: FltChannel['decoding'] } {
  const samples = new Float64Array(points)
  const type = definition?.type
  const qbit = definition?.qbit ?? 0
  if (width === 32 && type === 'float') {
    let usable = true
    let denormal = 0
    for (let i = 0; i < points; i++) {
      const value = view.getFloat32(start + i * 4, true)
      samples[i] = value
      if (!Number.isFinite(value)) usable = false
      else if (value !== 0 && Math.abs(value) < 1e-30) denormal++
    }
    // 现场 XZ27 记录里有 .dev 声明为 float、实际按整数保存的通道，按 float 读会全是非规格化小数
    if (usable && denormal * 2 <= points) return { samples, decoding: 'float32' }
  }
  const decoding = width === 32 ? 'int32' : 'int16'
  for (let i = 0; i < points; i++) {
    // 16 位卡把大端 int16 写在每个 4 字节槽的前两个字节
    samples[i] = width === 32 ? view.getInt32(start + i * 4, true) : view.getInt16(start + i * 4, false)
  }
  if (type === 'unsigned') {
    for (let i = 0; i < points; i++) samples[i] = width === 32 ? samples[i] >>> 0 : samples[i] & 0xffff
  }
  if (qbit && qbit >= 0 && qbit <= 31) {
    const scale = 2 ** -qbit
    for (let i = 0; i < points; i++) samples[i] *= scale
  }
  return { samples, decoding }
}

/** 录波头部（不含采样数据）；文件列表只读取文件开头即可得到 */
export interface FltHeader {
  /** 头部设备名，如 inu_v3.15；也可能只有 afe / inu */
  device: string
  side: ConverterSide
  width: 16 | 32
  code: number
  timestamp: FltTimestamp
  points: number
  /** 头部原始“采样分频”字段 */
  sampleDivider: number
  triggerIndex: number
  analogCount: number
  digitalCount: number
  /** 通道地址描述区起点 */
  descriptorStart: number
  /** 采样区起点 */
  sampleStart: number
}

/** 文件列表只读取文件开头这么多字节来解析头部（设备名通常不足 16 字节） */
export const FLT_HEADER_PROBE_BYTES = 1024

function readHeader(bytes: Uint8Array, view: DataView): FltHeader {
  if (view.getUint32(0, true) !== 100) throw new Error('故障录波版本无效')
  const [device, start] = readDeviceString(bytes, 4)
  if (start + HEADER_SIZE > bytes.length) throw new Error('头部不完整')
  const fields = [view.getUint16(start, true)]
  for (let i = 1; i < HEADER_FIELDS; i++) fields.push(view.getUint32(start + 2 + (i - 1) * 4, true))
  // fields: 0 位宽 1 代码 2-7 年月日时分秒 8 点数 9 采样分频 10 触发点 11 模拟量数 12 数字量数
  const [width, code, year, month, day, hour, minute, second, points, sampleDivider, triggerIndex, analogCount, digitalCount] = fields
  if (!(width === 16 || width === 32) || points < 1 || points > 4096 || Math.max(analogCount, digitalCount) > 32) {
    throw new Error('故障录波采样参数无效')
  }
  if (analogCount + digitalCount === 0 || triggerIndex > points) throw new Error('故障录波通道或触发点无效')
  const timestamp = { year, month, day, hour, minute, second }
  if (!validDate(timestamp)) throw new Error('录波时间无效')
  const descriptorStart = start + HEADER_SIZE
  return {
    device,
    side: sideOfDevice(device),
    width,
    code,
    timestamp,
    points,
    sampleDivider,
    triggerIndex,
    analogCount,
    digitalCount,
    descriptorStart,
    sampleStart: descriptorStart + 2 * (analogCount + 2 * digitalCount),
  }
}

/** 只解析头部（可传入文件开头的一段字节），用于文件列表；数据长度在 parseFlt 时校验 */
export function readFltHeader(buffer: ArrayBuffer, name = 'record'): FltHeader {
  try {
    return readHeader(new Uint8Array(buffer), new DataView(buffer))
  } catch (error) {
    throw new FltFormatError(`${name} 的故障录波格式无法读取`, { cause: error })
  }
}

/**
 * 解析一条 FLT v100 故障录波；提供对应型号的 .dev 定义时按其类型、Q 格式解码并给出中文通道名，
 * 否则按整数解码、以地址命名（与 Observer 无定义时的行为一致）。
 */
export function parseFlt(buffer: ArrayBuffer, definition?: DeviceDefinition | null, name = 'record'): FltRecord {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  let header: FltHeader
  let descriptors: number[]
  try {
    header = readHeader(bytes, view)
    const { analogCount, digitalCount, points, descriptorStart, sampleStart } = header
    const channelBytes = points * 4
    const sampleSize = bytes.length - sampleStart
    const hasDigitalWords = sampleSize === (analogCount + 1) * channelBytes
    if (!hasDigitalWords && (digitalCount || sampleSize !== analogCount * channelBytes)) {
      throw new Error('故障录波数据长度无效')
    }
    descriptors = []
    for (let i = 0; i < analogCount + 2 * digitalCount; i++) descriptors.push(view.getUint16(descriptorStart + i * 2, true))
  } catch (error) {
    throw new FltFormatError(`${name} 的故障录波格式无法读取`, { cause: error })
  }

  const { width, points, analogCount, digitalCount, sampleStart } = header
  const definitions = faultDefinitions(definition)
  const addresses = descriptors.slice(0, analogCount + digitalCount)
  const bits = descriptors.slice(analogCount + digitalCount)
  const channelBytes = points * 4
  const channels: FltChannel[] = []

  addresses.slice(0, analogCount).forEach((address, index) => {
    const item = definitions.analog.get(address)
    const { samples, decoding } = decodeAnalog(view, sampleStart + index * channelBytes, points, width, item)
    channels.push({
      index,
      kind: 'analog',
      address,
      name: item?.name ?? '',
      hint: item?.hint ?? '',
      label: item?.hint || item?.name || `0x${hex4(address)}`,
      unit: item?.unit ?? '',
      declaredType: item?.type,
      decoding,
      samples,
    })
  })

  if (digitalCount) {
    const wordStart = sampleStart + analogCount * channelBytes
    addresses.slice(analogCount).forEach((address, index) => {
      const bit = bits[index]
      const item = definitions.digital.get(digitalKey(address, bit))
      const samples = new Float64Array(points)
      // 第 index 个数字量取数字量字的第 index 位（描述区位号只用于匹配定义，同 Observer）
      for (let i = 0; i < points; i++) samples[i] = (view.getUint32(wordStart + i * 4, true) >>> index) & 1
      channels.push({
        index: analogCount + index,
        kind: 'digital',
        address,
        bit,
        name: item?.name ?? '',
        hint: item?.hint ?? '',
        label: item?.hint || item?.name || `0x${hex4(address)}.${bit}`,
        unit: '',
        samples,
      })
    })
  }

  const { descriptorStart: _descriptorStart, sampleStart: _sampleStart, ...summary } = header
  return { ...summary, channels }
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
