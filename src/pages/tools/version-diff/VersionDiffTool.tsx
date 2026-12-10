import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { DataSource, ParseFailure, SymbolsDoc } from '../../../types'
import { useData } from '../../../lib/DataContextStore'
import { hrefFor, replaceRoute } from '../../../lib/router'
import { channelHref } from '../../../lib/channelRefs'
import { CHANNEL_GROUPS } from '../../../lib/channels'
import type { ChannelGroup } from '../../../lib/channelTypes'
import {
  CHANGE_KIND_ZH,
  changeItemZh,
  diffDocs,
  fieldMeta,
  FIELD_CATEGORIES,
  META_FIELDS,
  type ChangeKind,
  type ChannelDiff,
  type FieldCategory,
  type TransitionDiff,
  type VersionDiff,
} from '../../../lib/versionDiff'
import { ChannelDiffItem, TransitionDiffItem } from './DiffItems'

const TOOL = 'version-diff'
const PAGE_SIZE = 80

type Section = 'channels' | 'alarms' | 'states'
const SECTIONS: ReadonlyArray<{ key: Section; zh: string; en: string }> = [
  { key: 'channels', zh: '变量', en: 'Channels' },
  { key: 'alarms', zh: '报警', en: 'Alarms' },
  { key: 'states', zh: '状态机', en: 'State Machines' },
]

const BRAND_ZH: Record<string, string> = { bachmann: '巴赫曼', beckhoff: '倍福' }

const isTestSource = (source: DataSource) => source.label.includes('测试')

/**
 * 默认：对比侧为当前数据源，基准侧为列表中其后最近的（更早的）数据源；
 * 清单按新→旧排列，标为“测试”的数据源不与正式版本自动配对。
 */
function resolvePair(sources: DataSource[], activeId: string | null, a?: string, b?: string): [string, string] | null {
  if (sources.length < 2) return null
  const has = (id?: string): id is string => Boolean(id && sources.some((s) => s.id === id))
  if (has(a) && has(b)) return [a, b]
  const bIndex = Math.max(0, sources.findIndex((s) => s.id === (has(b) ? b : activeId)))
  if (has(a)) return [a, sources[bIndex].id]
  const test = isTestSource(sources[bIndex])
  const peers = sources.map((source, index) => ({ source, index })).filter(({ source, index }) => index !== bIndex && isTestSource(source) === test)
  const base =
    peers.find(({ index }) => index > bIndex) ??
    peers.findLast(({ index }) => index < bIndex) ?? { source: sources[bIndex + 1 < sources.length ? bIndex + 1 : bIndex - 1] }
  return [base.source.id, sources[bIndex].id]
}

interface Loaded {
  key: string
  a?: SymbolsDoc
  b?: SymbolsDoc
  error?: ParseFailure
}

/** 检修工具 · 版本对比：两个 symbols 数据源之间的变量、报警与状态机差异 */
export function VersionDiffTool({ params }: { params: string[] }) {
  const { sources, activeId, doc: activeDoc, loadSourceDoc } = useData()
  const pair = resolvePair(sources, activeId, params[0], params[1])
  const section: Section = SECTIONS.some((s) => s.key === params[2]) ? (params[2] as Section) : 'channels'
  const pairKey = pair ? pair.join('\n') : ''
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    if (!pairKey) return
    let cancelled = false
    Promise.all(pairKey.split('\n').map((id) => loadSourceDoc(id))).then(([ra, rb]) => {
      if (cancelled) return
      if (!ra.ok) setLoaded({ key: pairKey, error: ra.error })
      else if (!rb.ok) setLoaded({ key: pairKey, error: rb.error })
      else setLoaded({ key: pairKey, a: ra.doc, b: rb.doc })
    })
    return () => {
      cancelled = true
    }
  }, [pairKey, loadSourceDoc])

  const ready = loaded?.key === pairKey ? loaded : null
  const diff = useMemo(() => (ready?.a && ready.b ? diffDocs(ready.a, ready.b) : null), [ready])

  if (!sources.length) return <div className="tool"><p className="tool-loading">正在读取数据源列表…</p></div>
  if (!pair) {
    return (
      <div className="tool">
        <p className="tool-loading">至少需要两个数据源才能对比，可从右上角“数据源”上传 symbols.xml。</p>
      </div>
    )
  }

  const [aId, bId] = pair
  const go = (a: string, b: string, next: Section = section) => replaceRoute('tools', TOOL, a, b, next)
  const activeSide = activeId === bId ? 'b' : activeId === aId ? 'a' : null
  const linkDoc = activeSide ? activeDoc : null

  return (
    <div className="tool tool-vd">
      <div className="vd-pickers">
        <SourcePicker label="基准" en="Base" value={aId} sources={sources} activeId={activeId} onChange={(id) => go(id, bId)} />
        <button type="button" className="vd-swap" onClick={() => go(bId, aId)} title="交换基准与对比" aria-label="交换基准与对比">
          ⇄
        </button>
        <SourcePicker label="对比" en="Compare" value={bId} sources={sources} activeId={activeId} onChange={(id) => go(aId, id)} />
      </div>

      {ready?.error && (
        <p className="tool-error">
          {ready.error.title}
          {ready.error.detail && <small> · {ready.error.detail}</small>}
        </p>
      )}
      {!ready && <p className="tool-loading">正在读取并解析两个版本…</p>}
      {aId === bId && <p className="tool-notice">基准与对比是同一个数据源，请选择另一个版本。</p>}
      {ready?.a && ready.b && ready.a.meta.brand !== ready.b.meta.brand && (
        <p className="tool-notice">
          两个版本分别来自{BRAND_ZH[ready.a.meta.brand]}与{BRAND_ZH[ready.b.meta.brand]}主控，程序结构不同，差异会非常多，仅供参考。
        </p>
      )}

      {diff && ready?.a && ready.b && (
        <>
          <MetaTable a={ready.a} b={ready.b} diff={diff} />
          <div className="tool-tabs" role="tablist" aria-label="差异分类">
            {SECTIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={section === item.key}
                onClick={() => go(aId, bId, item.key)}
              >
                {item.zh} <span className="vd-count">{sectionCount(diff, item.key)}</span>
                <span className="en">{item.en}</span>
              </button>
            ))}
          </div>
          {section === 'states' ? (
            <StatesSection key={pairKey} diff={diff} linkDoc={linkDoc} />
          ) : (
            <ChannelSection
              key={`${pairKey}|${section}`}
              items={section === 'alarms' ? diff.alarms : diff.channels}
              alarm={section === 'alarms'}
              linkDoc={linkDoc}
            />
          )}
          <p className="vd-footnote">
            按通道名、状态名配对比较，改名会显示为一删一增；已忽略程序表行号等位置信息与表达式中的空白差异。
            {activeSide ? '“查看详情”打开当前数据源中的对应条目。' : '基准或对比之一为当前数据源时，可直接跳转查看详情。'}
          </p>
        </>
      )}
    </div>
  )
}

function sectionCount(diff: VersionDiff, section: Section): number {
  if (section === 'channels') return diff.channels.length
  if (section === 'alarms') return diff.alarms.length
  return diff.transitions.length + diff.states.length + diff.machines.added.length + diff.machines.removed.length
}

function SourcePicker(props: {
  label: string
  en: string
  value: string
  sources: DataSource[]
  activeId: string | null
  onChange: (id: string) => void
}) {
  const current = props.sources.find((s) => s.id === props.value)
  return (
    <label className="vd-picker">
      <span className="vd-picker-label">
        {props.label} <small>{props.en}</small>
      </span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)} title={current?.fileName}>
        {props.sources.map((source) => (
          <option key={source.id} value={source.id}>
            {source.label}
            {source.id === props.activeId ? '（当前数据源）' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

function MetaTable({ a, b, diff }: { a: SymbolsDoc; b: SymbolsDoc; diff: VersionDiff }) {
  const changed = new Set(diff.meta.map((change) => change.field))
  const show = (doc: SymbolsDoc, key: (typeof META_FIELDS)[number]['key']) => {
    const value = doc.meta[key]
    return key === 'brand' ? BRAND_ZH[String(value)] ?? String(value) : String(value ?? '') || '—'
  }
  return (
    <table className="vd-meta">
      <thead>
        <tr>
          <th scope="col">项目</th>
          <th scope="col">基准</th>
          <th scope="col">对比</th>
        </tr>
      </thead>
      <tbody>
        {META_FIELDS.map((field) => (
          <tr key={field.key} className={changed.has(field.key) ? 'changed' : undefined}>
            <th scope="row">{field.zh}</th>
            <td>{show(a, field.key)}</td>
            <td>{show(b, field.key)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type KindFilter = 'all' | ChangeKind
const KIND_FILTERS: KindFilter[] = ['all', 'changed', 'added', 'removed']

function KindSeg({ value, counts, onChange }: { value: KindFilter; counts: Record<KindFilter, number>; onChange: (k: KindFilter) => void }) {
  return (
    <div className="seg" role="group" aria-label="变化类型">
      {KIND_FILTERS.map((kind) => (
        <button key={kind} type="button" aria-pressed={value === kind} onClick={() => onChange(kind)}>
          {kind === 'all' ? '全部' : CHANGE_KIND_ZH[kind]} {counts[kind]}
        </button>
      ))}
    </div>
  )
}

function countKinds<T extends { kind: ChangeKind }>(items: T[]): Record<KindFilter, number> {
  const counts: Record<KindFilter, number> = { all: items.length, changed: 0, added: 0, removed: 0 }
  for (const item of items) counts[item.kind]++
  return counts
}

function ChannelSection({ items, alarm, linkDoc }: { items: ChannelDiff[]; alarm: boolean; linkDoc: SymbolsDoc | null }) {
  const [kind, setKind] = useState<KindFilter>('all')
  const [categories, setCategories] = useState<ReadonlySet<FieldCategory>>(() => new Set(FIELD_CATEGORIES.map((c) => c.key)))
  const [group, setGroup] = useState<ChannelGroup | 'all'>('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const deferredQuery = useDeferredValue(query.trim().toLowerCase())

  const zhCache = useMemo(() => new Map<ChannelDiff, string>(), [])
  const zhOf = (item: ChannelDiff) => {
    let zh = zhCache.get(item)
    if (zh === undefined) zhCache.set(item, (zh = changeItemZh(item, alarm).toLowerCase()))
    return zh
  }

  const base = items.filter(
    (item) =>
      (item.kind !== 'changed' || item.fields.some((change) => categories.has(fieldMeta(change.field).category))) &&
      (group === 'all' || item.group === group) &&
      (!deferredQuery || item.name.toLowerCase().includes(deferredQuery) || zhOf(item).includes(deferredQuery)),
  )
  const counts = countKinds(base)
  const visible = kind === 'all' ? base : base.filter((item) => item.kind === kind)
  const groups = CHANNEL_GROUPS.filter((meta) => meta.key !== 'alarm' && items.some((item) => item.group === meta.key))

  const toggleCategory = (key: FieldCategory) => {
    setLimit(PAGE_SIZE)
    setCategories((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next.size ? next : prev
    })
  }

  return (
    <div className="vd-section">
      <div className="vd-filters">
        <KindSeg value={kind} counts={counts} onChange={(k) => { setKind(k); setLimit(PAGE_SIZE) }} />
        {!alarm && groups.length > 1 && (
          <select
            className="vd-group"
            value={group}
            onChange={(e) => { setGroup(e.target.value as ChannelGroup | 'all'); setLimit(PAGE_SIZE) }}
            aria-label="变量类型"
          >
            <option value="all">全部类型</option>
            {groups.map((meta) => (
              <option key={meta.key} value={meta.key}>
                {meta.zh}（{meta.prefixes}）
              </option>
            ))}
          </select>
        )}
        <input
          type="search"
          value={query}
          placeholder={alarm ? '报警名 / 中文名' : '变量名 / 中文名'}
          aria-label="筛选"
          onChange={(e) => { setQuery(e.target.value); setLimit(PAGE_SIZE) }}
        />
      </div>
      <div className="vd-cats" role="group" aria-label="修改项字段类别">
        <span className="vd-cats-label">修改项包含：</span>
        {FIELD_CATEGORIES.map((cat) => (
          <button key={cat.key} type="button" aria-pressed={categories.has(cat.key)} title={cat.note} onClick={() => toggleCategory(cat.key)}>
            {cat.zh}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="tool-loading">{items.length ? '没有符合筛选条件的差异' : '两个版本在这一类上没有差异'}</p>
      ) : (
        <ul className="vd-list">
          {visible.slice(0, limit).map((item) => (
            <ChannelDiffItem
              key={`${item.kind}:${item.name}`}
              item={item}
              alarm={alarm}
              categories={categories}
              href={linkDoc?.channelIndex.has(item.name) ? channelHref(item.name, linkDoc) : null}
            />
          ))}
        </ul>
      )}
      {visible.length > limit && (
        <button type="button" className="vd-more" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
          再显示 {Math.min(PAGE_SIZE, visible.length - limit)} 条（剩余 {visible.length - limit}）
        </button>
      )}
    </div>
  )
}

function StatesSection({ diff, linkDoc }: { diff: VersionDiff; linkDoc: SymbolsDoc | null }) {
  const [kind, setKind] = useState<KindFilter>('all')
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query.trim().toLowerCase())

  const matches = (item: TransitionDiff) =>
    !q ||
    [item.machine, item.state, item.next, ...item.before.map((r) => r.condition), ...item.after.map((r) => r.condition)].some((text) =>
      text.toLowerCase().includes(q),
    )
  const base = diff.transitions.filter(matches)
  const counts = countKinds(base)
  const visible = kind === 'all' ? base : base.filter((item) => item.kind === kind)
  const byMachine = new Map<string, TransitionDiff[]>()
  for (const item of visible) {
    const list = byMachine.get(item.machine)
    if (list) list.push(item)
    else byMachine.set(item.machine, [item])
  }
  const stateHref = (machine: string, state: string) =>
    linkDoc?.stateIndex.get(machine)?.has(state) ? hrefFor('states', machine, state) : null

  const addedStates = diff.states.filter((s) => s.kind === 'added')
  const removedStates = diff.states.filter((s) => s.kind === 'removed')

  return (
    <div className="vd-section">
      {(diff.machines.added.length > 0 || diff.machines.removed.length > 0) && (
        <p className="tool-notice">
          {diff.machines.added.length > 0 && <>新增状态机：{diff.machines.added.join('、')}（其转换全部列为新增）。</>}
          {diff.machines.removed.length > 0 && <>删除状态机：{diff.machines.removed.join('、')}（其转换全部列为删除）。</>}
        </p>
      )}
      {(addedStates.length > 0 || removedStates.length > 0) && (
        <div className="vd-states">
          {addedStates.length > 0 && (
            <div>
              <span className="vd-kind vd-kind-added">新增状态</span>
              {addedStates.map((s) => <code key={`${s.machine}.${s.state}`}>{s.machine}.{s.state}</code>)}
            </div>
          )}
          {removedStates.length > 0 && (
            <div>
              <span className="vd-kind vd-kind-removed">删除状态</span>
              {removedStates.map((s) => <code key={`${s.machine}.${s.state}`}>{s.machine}.{s.state}</code>)}
            </div>
          )}
        </div>
      )}
      <div className="vd-filters">
        <KindSeg value={kind} counts={counts} onChange={setKind} />
        <input type="search" value={query} placeholder="状态名 / 条件" aria-label="筛选状态转换" onChange={(e) => setQuery(e.target.value)} />
      </div>
      {visible.length === 0 ? (
        <p className="tool-loading">{diff.transitions.length ? '没有符合筛选条件的状态转换差异' : '两个版本的状态转换没有差异'}</p>
      ) : (
        [...byMachine].map(([machine, list]) => (
          <section key={machine} className="vd-machine">
            <h3>
              {machine} <small>{list.length} 处</small>
            </h3>
            <ul className="vd-list">
              {list.map((item) => (
                <TransitionDiffItem
                  key={`${item.kind}:${item.state}:${item.next}`}
                  item={item}
                  href={stateHref(item.machine, item.state)}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
