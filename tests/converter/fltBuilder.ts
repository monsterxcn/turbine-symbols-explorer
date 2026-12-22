/**
 * 测试用：按 Observer .flt 格式合成录波字节（布局见 src/lib/converter/flt.ts 文件头注释）。
 * 采样值按“4 字节槽的原始位”给出（uint32），浮点通道用 float32Bits 转换。
 */
export interface FltSpec {
  /** 格式标记，默认 100 */
  format?: number
  /** 设备 ID，默认 inu_v2.0 */
  device?: string
  /** 设备 ID 之后的 uint16 头部标记，默认 16（v2.0） */
  marker?: number
  code?: number
  /** 年、月、日、时、分、秒 */
  time?: [number, number, number, number, number, number]
  /** 采样点数，默认取第一个通道的样本数 */
  points?: number
  divider?: number
  trigger?: number
  /** 头部通道数，默认 addresses.length */
  channelCount?: number
  addresses: number[]
  /** 每个通道的 4 字节槽原始值（uint32），长度应等于点数 */
  slots: number[][]
  /** 采样区之后的尾部填充字节数 */
  trailing?: number
}

export function float32Bits(value: number): number {
  const view = new DataView(new ArrayBuffer(4))
  view.setFloat32(0, value, true)
  return view.getUint32(0, true)
}

export function buildFlt(spec: FltSpec): ArrayBuffer {
  const device = spec.device ?? 'inu_v2.0'
  const points = spec.points ?? spec.slots[0]?.length ?? 0
  const [year, month, day, hour, minute, second] = spec.time ?? [2026, 8, 28, 16, 54, 19]
  const fields = [
    spec.code ?? 0x0001,
    year,
    month,
    day,
    hour,
    minute,
    second,
    points,
    spec.divider ?? 1,
    spec.trigger ?? 0,
    spec.channelCount ?? spec.addresses.length,
    0,
  ]
  const headerBytes = 4 + device.length + 1 + 2 + fields.length * 4 + spec.addresses.length * 2
  const dataBytes = spec.slots.reduce((sum, channel) => sum + channel.length * 4, 0)
  const buffer = new ArrayBuffer(headerBytes + dataBytes + (spec.trailing ?? 0))
  const view = new DataView(buffer)
  let cursor = 0
  view.setUint32(cursor, spec.format ?? 100, true)
  cursor += 4
  for (const char of device) view.setUint8(cursor++, char.charCodeAt(0))
  view.setUint8(cursor++, 0)
  view.setUint16(cursor, spec.marker ?? 16, true)
  cursor += 2
  for (const field of fields) {
    view.setUint32(cursor, field, true)
    cursor += 4
  }
  for (const address of spec.addresses) {
    view.setUint16(cursor, address, true)
    cursor += 2
  }
  for (const channel of spec.slots) {
    for (const slot of channel) {
      view.setUint32(cursor, slot >>> 0, true)
      cursor += 4
    }
  }
  return buffer
}
