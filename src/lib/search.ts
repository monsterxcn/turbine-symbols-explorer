import type { SymbolsDoc } from '../types'
import { collectAlarms } from './alarms'
import { channelRouteSegments, channelZh } from './channels'
import { channelKind, KIND_LABEL, type ChannelKind } from './trace'
import { categoryZh, descZh, machineZh, stateZh, ALARM_CATEGORY_ZH } from './zh'
import { channelAliasText, normalizeSearchText } from './translations'
import { descriptionTranslationSnapshot } from './descriptionTranslations'

/** 搜索结果分区 */
export type SearchSection = 'state' | 'alarm' | 'channel'

export const SECTION_META: Record<SearchSection, { zh: string; en: string }> = {
  state: { zh: '状态', en: 'States' },
  alarm: { zh: '报警', en: 'Alarms' },
  channel: { zh: '参数变量', en: 'Channels' },
}

/** 参与检索的字段（label 用于命中来源提示） */
export interface SearchField {
  label: string
  text: string
  /** 表达式字段以代码样式展示命中片段 */
  code?: boolean
}

export interface SearchEntry {
  section: SearchSection
  /** 主标题（英文名） */
  title: string
  /** 中文名（可能为空） */
  zh: string
  /** 徽标（复用 tt-kind k-* 配色） */
  kind: ChannelKind | 'state'
  kindZh: string
  /** 右侧上下文（如所属状态机 / 报警分类） */
  context?: string
  fields: SearchField[]
  /** 点击跳转：[page, ...segs] */
  route: string[]
  /** 小写化全文缓存 */
  haystack: string
}

export interface SearchHit {
  entry: SearchEntry
  /** 命中的第一个字段（标题/中文命中时为 null，直接高亮标题行） */
  field: SearchField | null
  score: number
}

const buildHaystack = (entry: Omit<SearchEntry, 'haystack'>): string =>
  [entry.title, entry.zh, entry.context ?? '', ...entry.fields.map((f) => f.text)]
    .flatMap((value) => [value.toLowerCase(), normalizeSearchText(value)])
    .join('\n')

const push = (list: SearchEntry[], entry: Omit<SearchEntry, 'haystack'>) => {
  list.push({ ...entry, haystack: buildHaystack(entry) })
}

const INDEX_CACHE = new WeakMap<SymbolsDoc, { revision: number; entries: SearchEntry[] }>()

/** 为整份 symbols 文档建立搜索索引（同一文档只构建一次，跨页面复用） */
export function buildSearchIndex(doc: SymbolsDoc): SearchEntry[] {
  const revision = descriptionTranslationSnapshot().revision
  const cached = INDEX_CACHE.get(doc)
  if (cached?.revision === revision) return cached.entries
  const entries: SearchEntry[] = []

  // ---- 状态 ----
  for (const [machine, states] of doc.states) {
    for (const st of states) {
      const fields: SearchField[] = []
      if (st.descriptionEn) {
        fields.push({ label: '描述', text: st.descriptionEn })
        const zh = descZh(st.descriptionEn)
        if (zh) fields.push({ label: '描述', text: zh })
      }
      if (st.category) fields.push({ label: '分类', text: `${st.category} ${categoryZh(st.category)}`.trim() })
      if (st.entryAction) fields.push({ label: '入口动作', text: st.entryAction, code: true })
      for (const t of st.outgoing) {
        if (t.condition) fields.push({ label: `转换条件 → ${t.next}`, text: t.condition, code: true })
      }
      push(entries, {
        section: 'state',
        title: st.name,
        zh: stateZh(st.name),
        kind: 'state',
        kindZh: '状态',
        context: `${machineZh(machine)} ${machine}`,
        fields,
        route: ['states', machine, st.name],
      })
    }
  }

  // ---- 报警 ----
  for (const group of collectAlarms(doc)) {
    for (const alarm of group.alarms) {
      const fields: SearchField[] = []
      if (alarm.displayNameEn && alarm.displayNameEn !== alarm.name) {
        fields.push({ label: '显示名', text: alarm.displayNameEn })
      }
      if (alarm.scadaCode) fields.push({ label: 'SCADA 码', text: alarm.scadaCode })
      if (alarm.descriptionEn) fields.push({ label: '描述', text: alarm.descriptionEn })
      if (alarm.descriptionZh) fields.push({ label: '描述', text: alarm.descriptionZh })
      if (alarm.aliases.length) fields.push({ label: 'SCADA 原译', text: alarm.aliases.join('；') })
      if (alarm.condition) fields.push({ label: '报警条件', text: alarm.condition, code: true })
      if (alarm.level) fields.push({ label: '等级', text: alarm.level })
      push(entries, {
        section: 'alarm',
        title: alarm.name,
        zh: alarm.zh,
        kind: 'alarm',
        kindZh: '报警',
        context: `${ALARM_CATEGORY_ZH[alarm.category]?.zh ?? ''} ${alarm.category}`.trim(),
        fields,
        route: ['alarms', alarm.category, alarm.name],
      })
    }
  }

  // ---- 参数变量（报警通道已在报警分区，避免重复） ----
  for (const ch of doc.channels) {
    const name = ch.Name ?? ''
    if (!name) continue
    const kind = channelKind(name)
    if (kind === 'alarm') continue
    const fields: SearchField[] = []
    if (ch.DisplayNameen_GB && ch.DisplayNameen_GB !== name) {
      fields.push({ label: '显示名', text: ch.DisplayNameen_GB })
      const displayZh = descZh(ch.DisplayNameen_GB)
      if (displayZh) fields.push({ label: '显示名', text: displayZh })
    }
    if (ch.Descriptionen_GB) {
      fields.push({ label: '描述', text: ch.Descriptionen_GB })
      const descriptionZh = descZh(ch.Descriptionen_GB)
      if (descriptionZh) fields.push({ label: '描述', text: descriptionZh })
    }
    if (ch.Descriptionzh_CN) fields.push({ label: '描述', text: ch.Descriptionzh_CN })
    if (ch.DisplayLocationen_GB) {
      fields.push({ label: '显示位置', text: ch.DisplayLocationen_GB })
    }
    const aliases = channelAliasText(ch)
    if (aliases) fields.push({ label: 'SCADA 原译', text: aliases })
    if (ch.Expression) fields.push({ label: '变量表达式', text: ch.Expression, code: true })
    if (ch.CalibrationExpression) fields.push({ label: '换算表达式', text: ch.CalibrationExpression, code: true })
    if (ch.OCalibrationExpression) fields.push({ label: '输出表达式', text: ch.OCalibrationExpression, code: true })
    const address = ch.BachmannAddress || ch.IOBachmannAddress
    if (address) fields.push({ label: '硬件地址', text: address, code: true })
    push(entries, {
      section: 'channel',
      title: name,
      zh: channelZh(ch),
      kind,
      kindZh: KIND_LABEL[kind].zh,
      context: ch.DataType || undefined,
      fields,
      route: ['params', ...channelRouteSegments(name)],
    })
  }

  INDEX_CACHE.set(doc, { revision, entries })
  return entries
}

/** 查询拆分为空白分隔的关键词（全部小写；全部命中才算匹配） */
export function queryTokens(query: string): string[] {
  return normalizeSearchText(query).split(/\s+/).filter(Boolean)
}

/**
 * 相关度评分（越小越靠前）：
 * 标题精确命中 < 标题前缀 < 标题包含 < 中文名包含 < 其他字段命中。
 */
function scoreEntry(entry: SearchEntry, tokens: string[]): number {
  const title = normalizeSearchText(entry.title)
  const zh = normalizeSearchText(entry.zh)
  let worst = 0
  for (const token of tokens) {
    let s: number
    if (title === token) s = 0
    else if (title.startsWith(token)) s = 1
    else if (title.includes(token)) s = 2
    else if (zh.includes(token)) s = 3
    else s = 4
    worst = Math.max(worst, s)
  }
  return worst
}

/** 执行检索：所有关键词均命中的条目，按相关度与标题排序 */
export function searchEntries(index: SearchEntry[], query: string): SearchHit[] {
  const tokens = queryTokens(query)
  if (tokens.length === 0) return []
  const hits: SearchHit[] = []
  for (const entry of index) {
    if (!tokens.every((token) => entry.haystack.includes(token))) continue
    const score = scoreEntry(entry, tokens)
    // 命中提示：标题/中文之外的第一个命中字段
    const field =
      score >= 4
        ? entry.fields.find((f) => tokens.some((t) => normalizeSearchText(f.text).includes(t))) ?? null
        : null
    hits.push({ entry, field, score })
  }
  return hits.sort(
    (a, b) => a.score - b.score || a.entry.title.localeCompare(b.entry.title),
  )
}

/** 从长文本截取包含首个关键词的片段（用于命中提示） */
export function snippetAround(text: string, tokens: string[], radius = 46): string {
  const lower = text.toLowerCase()
  let pos = -1
  for (const token of tokens) {
    pos = lower.indexOf(token)
    if (pos >= 0) break
  }
  if (pos < 0) pos = 0
  const start = Math.max(0, pos - radius)
  const end = Math.min(text.length, pos + radius * 2)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}
