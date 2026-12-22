/**
 * 龙源变频器 Observer 设备定义（.dev）解析。
 * 移植自 observer-native/observer_data.py 的 load_device：INI 风格、GB18030 编码，
 * [device] 段为元数据，可重复的 [par] / [var] 段为参数与变量定义。
 *
 * 本文件不依赖浏览器 API，scripts/build-converter-data.mjs 也直接用 Node 加载它。
 */

export type DeviceItemType = 'signed' | 'unsigned' | 'float' | 'bit' | string

export interface DeviceItem {
  /** [par] 参数 / [var] 变量 */
  section: 'par' | 'var'
  name: string
  address: number
  type: DeviceItemType
  /** Q 格式小数位数；bit 类型时为位号 */
  qbit: number
  hint?: string
  unit?: string
  min?: number
  max?: number
}

export interface DeviceDefinition {
  metadata: Record<string, string>
  items: DeviceItem[]
}

export class DeviceFormatError extends Error {}

/** 按 Observer 的规则解码 .dev 文本：带 UTF-8 BOM 时按 UTF-8，否则按 GB18030 */
export function decodeDeviceText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3))
  }
  return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
}

interface Block {
  section: string
  fields: Map<string, string>
  line: number
}

function* blocks(source: string, name: string): Generator<Block> {
  let section: string | null = null
  let fields = new Map<string, string>()
  let start = 0
  const lines = source.split(/\r\n|\r|\n/)
  for (let index = 0; index < lines.length; index++) {
    const number = index + 1
    const line = lines[index].trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      if (section !== null) yield { section, fields, line: start }
      section = line.slice(1, -1).trim().toLowerCase()
      fields = new Map()
      start = number
      continue
    }
    const equals = line.indexOf('=')
    const key = (equals < 0 ? line : line.slice(0, equals)).trim().toLowerCase()
    if (section === null || equals < 0 || !key) {
      throw new DeviceFormatError(`${name} 第 ${number} 行格式无效`)
    }
    if (fields.has(key)) throw new DeviceFormatError(`${name} 第 ${number} 行字段重复：${key}`)
    fields.set(key, line.slice(equals + 1).trim())
  }
  if (section !== null) yield { section, fields, line: start }
}

/** Python int(value, 10) / float(value) 的严格等价：不接受空串、十六进制或尾随垃圾 */
function parseNumber(value: string): number {
  const text = value.trim()
  if (/^[+-]?\d+$/.test(text)) return Number.parseInt(text, 10)
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) throw new Error('数值无效')
  const result = Number(text)
  if (!Number.isFinite(result)) throw new Error('数值不是有限值')
  return result
}

function parseInteger(value: string, radix: 10 | 16): number {
  const text = value.trim()
  const pattern = radix === 16 ? /^0x[0-9a-f]+$/i : /^[+-]?\d+$/
  if (!pattern.test(text)) throw new Error('整数无效')
  return Number.parseInt(radix === 16 ? text.slice(2) : text, radix)
}

/** 解析 .dev 文本；保留重名或重地址的条目，录波按 definitionsByAddress 的规则取用 */
export function parseDeviceDefinition(source: string, name = 'device.dev'): DeviceDefinition {
  const metadata: Record<string, string> = {}
  const items: DeviceItem[] = []
  for (const { section, fields, line } of blocks(source, name)) {
    if (section === 'device') {
      for (const [key, value] of fields) metadata[key] = value
      continue
    }
    if (section !== 'par' && section !== 'var') continue
    const missing = ['name', 'address', 'type', 'qbit'].filter((key) => !fields.get(key))
    if (missing.length) throw new DeviceFormatError(`${name} 第 ${line} 行缺少字段 ${missing.join('、')}`)
    try {
      const address = fields.get('address')!
      const item: DeviceItem = {
        section,
        name: fields.get('name')!,
        address: parseInteger(address, address.toLowerCase().startsWith('0x') ? 16 : 10),
        type: fields.get('type')!.toLowerCase(),
        qbit: parseInteger(fields.get('qbit')!, 10),
      }
      const hint = fields.get('hint')
      const unit = fields.get('unit')
      if (hint) item.hint = hint
      if (unit) item.unit = unit
      if (fields.has('min')) item.min = parseNumber(fields.get('min')!)
      if (fields.has('max')) item.max = parseNumber(fields.get('max')!)
      items.push(item)
    } catch {
      throw new DeviceFormatError(`${name} 第 ${line} 行数值无效`)
    }
  }
  if (items.length === 0) throw new DeviceFormatError(`${name} 缺少参数或变量定义`)
  return { metadata, items }
}

/**
 * 录波解码用的地址索引（与 codex/evidence-diagnostics 分支 observer.ts 的 byAddress 规则一致）：
 * .flt 头只记录字地址、没有位号，所以某地址有且只有一个完整字定义（非 bit）时用它；
 * 没有字定义、且只有一个独立 bit 定义时才映射该 bit；多个字定义或多个 bit 别名无法唯一确定，不映射。
 */
export function definitionsByAddress(definition: DeviceDefinition | null | undefined): Map<number, DeviceItem> {
  const grouped = new Map<number, DeviceItem[]>()
  for (const item of definition?.items ?? []) {
    const list = grouped.get(item.address)
    if (list) list.push(item)
    else grouped.set(item.address, [item])
  }
  const result = new Map<number, DeviceItem>()
  for (const [address, items] of grouped) {
    const words = items.filter((item) => item.type !== 'bit')
    const canonical = words.length === 1 ? words[0] : words.length === 0 && items.length === 1 ? items[0] : undefined
    if (canonical) result.set(address, canonical)
  }
  return result
}

const identity = (item: DeviceItem | undefined) =>
  item ? JSON.stringify([item.section, item.name, item.hint ?? '', item.unit ?? '', item.qbit, item.type]) : ''

/**
 * 同一设备 ID 的多份 .dev（如 V2.3.1b 与 V2.4.1 都是 afe_v2.0 / inu_v2.0）在录波实际地址上的分歧：
 * 返回定义不一致（名称、说明、单位、Q 格式、类型任一不同，或一方未定义）的地址；地址 0 不参与比较。
 */
export function differingAddresses(indexes: Map<number, DeviceItem>[], addresses: number[]): number[] {
  if (indexes.length < 2) return []
  return [...new Set(addresses.filter((address) => address !== 0))].filter((address) => {
    const first = identity(indexes[0].get(address))
    return indexes.some((index) => identity(index.get(address)) !== first)
  })
}
