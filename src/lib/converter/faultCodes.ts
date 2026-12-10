/**
 * 变频器型号与故障排查手册对照。
 * 移植自 observer-native 的 profiles.py / fault_codes.py；手册条目由 scripts/build-converter-data.mjs
 * 从 observer-native/data/fault_codes.json 复制到 public/data/converter/fault-codes.json。
 */
import type { ConverterSide } from './flt'

export interface ConverterProfile {
  key: string
  label: string
  /** Observer 软件版本 */
  release: string
  /** Observer 软件目录名（数据来源） */
  folder: string
  /** .dev 修订号：录波头部设备名为 <side>_v<revision> */
  revision: string
}

/** 四种 Observer 型号；同名设备（afe_v2.0 / inu_v2.0）分属二期、三期 2MW，需要人工选择 */
export const CONVERTER_PROFILES: ConverterProfile[] = [
  { key: 'phase2-2mw', label: '龙源电气二代2MW变频器技改', release: 'V2.4.1', folder: 'ObserverV2.4.1', revision: '2.0' },
  { key: 'phase3-2mw', label: '龙源电气三代2MW变频器', release: 'V2.3.1b', folder: 'ObserverV2.3.1b', revision: '2.0' },
  { key: 'phase3-15mw', label: '日立换型龙源电气1.5MW变频器', release: 'V2.2', folder: 'Observer15_V2.2', revision: '3.15' },
  { key: 'sishui-2mw', label: 'ABB换型龙源电气2MW变频器', release: 'V2.1 Sishui', folder: 'Observer20_V2.1Sishui', revision: '3.20' },
]

export const SIDE_LABEL: Record<ConverterSide, { zh: string; en: string }> = {
  afe: { zh: '网侧', en: 'AFE · Grid side' },
  inu: { zh: '机侧', en: 'INU · Rotor side' },
}

/** 录波头部设备名对应的候选型号；只有 afe / inu 时型号无法从文件判断，返回全部 */
export function profilesFor(device: string): ConverterProfile[] {
  const description = device.toLowerCase()
  if (description === 'afe' || description === 'inu') return CONVERTER_PROFILES
  const side = description.startsWith('inu_') ? 'inu' : 'afe'
  return CONVERTER_PROFILES.filter((profile) => description === `${side}_v${profile.revision}`)
}

export interface ManualInfo {
  title: string
  revision: string
  file: string
  note: string
}

export interface FaultCodeEntry {
  hex: string
  decimal: number
  name: string
  advice: string
}

export interface FaultCodeBook {
  manuals: Record<string, ManualInfo>
  /** 型号 → 手册键 */
  profiles: Record<string, string>
  codes: Record<string, Partial<Record<ConverterSide, Record<string, FaultCodeEntry>>>>
}

export interface FaultLookup extends FaultCodeEntry {
  /** 条目所在手册键 */
  manual: string
  /** 是否来自当前型号对应的手册（否则为跨手册兜底匹配） */
  exact: boolean
}

/** 两个 2MW 型号共用设备描述但不共用手册；未知型号默认新换型手册 */
const DEFAULT_MANUAL = 'new'
const MANUAL_ORDER = ['new', 'p2', 'p3']

export const manualFor = (book: FaultCodeBook, profileKey: string) => book.profiles[profileKey] ?? DEFAULT_MANUAL

function entryIn(book: FaultCodeBook, manual: string, side: ConverterSide, code: number): FaultCodeEntry | undefined {
  return book.codes[manual]?.[side]?.[String(Math.trunc(code))]
}

/**
 * 查故障代码：优先查型号对应的手册；查不到（或型号未知）时依次在三份手册中查找，
 * 与 Observer 故障记录窗口的规则一致。
 */
export function lookupFaultCode(
  book: FaultCodeBook,
  side: ConverterSide,
  code: number,
  profileKey?: string | null,
): FaultLookup | null {
  if (profileKey) {
    const manual = manualFor(book, profileKey)
    const entry = entryIn(book, manual, side, code)
    if (entry) return { ...entry, manual, exact: true }
  }
  for (const manual of MANUAL_ORDER) {
    const entry = entryIn(book, manual, side, code)
    if (entry) return { ...entry, manual, exact: false }
  }
  return null
}

/** 手册条目列表（手册内按代码排序），供浏览与按名称 / 代码检索 */
export function manualEntries(book: FaultCodeBook, manual: string, side: ConverterSide): FaultCodeEntry[] {
  return Object.values(book.codes[manual]?.[side] ?? {}).sort((a, b) => a.decimal - b.decimal)
}

/**
 * 解析用户输入的故障代码：0x 前缀、h 后缀或含 A-F 时一定按十六进制；
 * 纯数字按 radix 解释（录波文件名与手册均以十六进制为主，默认十六进制）。
 */
export function parseCodeInput(text: string, radix: 16 | 10 = 16): number | null {
  const value = text.trim()
  if (!value) return null
  if (/^0x[0-9a-f]+$/i.test(value)) return Number.parseInt(value.slice(2), 16)
  if (/^[0-9a-f]+h$/i.test(value) || /^[0-9a-f]*[a-f][0-9a-f]*$/i.test(value)) {
    return Number.parseInt(value.replace(/h$/i, ''), 16)
  }
  if (/^\d+$/.test(value)) return Number.parseInt(value, radix)
  return null
}
