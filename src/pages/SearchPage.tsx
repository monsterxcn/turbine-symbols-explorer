import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import {
  buildSearchIndex,
  queryTokens,
  searchEntries,
  snippetAround,
  SECTION_META,
  type SearchHit,
  type SearchSection,
} from '../lib/search'
import { goto, replaceRoute } from '../lib/router'
import { IconSearch } from '../components/icons'

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[query?] */
  params: string[]
}

const SECTION_ORDER: SearchSection[] = ['state', 'alarm', 'channel']
/** 每个分区默认展示的条数，其余折叠 */
const SECTION_LIMIT = 20

/** 高亮文本中命中的关键词 */
function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  const pattern = useMemo(() => {
    if (tokens.length === 0) return null
    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    return new RegExp(`(${escaped.join('|')})`, 'gi')
  }, [tokens])
  if (!pattern) return <>{text}</>
  const parts = text.split(pattern)
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>,
      )}
    </>
  )
}

function ResultRow({ hit, tokens }: { hit: SearchHit; tokens: string[] }) {
  const { entry, field } = hit
  let snippet: ReactNode = null
  if (field) {
    snippet = (
      <div className={`sr-snippet${field.code ? ' sr-code' : ''}`}>
        <em>{field.label}</em>
        <span>
          <Highlight text={snippetAround(field.text, tokens)} tokens={tokens} />
        </span>
      </div>
    )
  }
  return (
    <button
      className="search-row"
      onClick={() => goto(entry.route[0] as 'states' | 'alarms' | 'params', ...entry.route.slice(1))}
    >
      <span className={`tt-kind k-${entry.kind}`}>{entry.kindZh}</span>
      <span className="sr-main">
        <span className="sr-title">
          <b><Highlight text={entry.title} tokens={tokens} /></b>
          {entry.zh && <i><Highlight text={entry.zh} tokens={tokens} /></i>}
        </span>
        {snippet}
      </span>
      {entry.context && <span className="sr-context">{entry.context}</span>}
    </button>
  )
}

function SectionBlock({
  section,
  hits,
  tokens,
}: {
  section: SearchSection
  hits: SearchHit[]
  tokens: string[]
}) {
  const [expanded, setExpanded] = useState(false)
  useEffect(() => setExpanded(false), [tokens.join(' ')])
  if (hits.length === 0) return null
  const meta = SECTION_META[section]
  const visible = expanded ? hits : hits.slice(0, SECTION_LIMIT)
  return (
    <section className="search-section">
      <h2>
        {meta.zh} <span className="en">{meta.en}</span>
        <em>{hits.length}</em>
      </h2>
      <div className="search-rows">
        {visible.map((hit) => (
          <ResultRow key={`${hit.entry.route.join('/')}`} hit={hit} tokens={tokens} />
        ))}
      </div>
      {hits.length > SECTION_LIMIT && !expanded && (
        <button className="search-more" onClick={() => setExpanded(true)}>
          展开其余 {hits.length - SECTION_LIMIT} 条 <span className="en">Show all</span>
        </button>
      )}
    </section>
  )
}

/**
 * 搜索页。路由即状态：#/search/<query>
 * 按名称、中文、描述与表达式全文检索状态、报警、参数与变量，分区展示结果。
 */
export function SearchPage({ doc, params }: Props) {
  const routeQuery = params[0] ?? ''
  const [query, setQuery] = useState(routeQuery)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef(0)

  // 数据源切换或外部路由变化时同步输入框
  useEffect(() => {
    setQuery(routeQuery)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeQuery, doc])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const index = useMemo(() => buildSearchIndex(doc), [doc])
  const tokens = useMemo(() => queryTokens(query), [query])
  const hits = useMemo(() => searchEntries(index, query), [index, query])
  const grouped = useMemo(() => {
    const map = new Map<SearchSection, SearchHit[]>()
    for (const hit of hits) {
      const list = map.get(hit.entry.section)
      if (list) list.push(hit)
      else map.set(hit.entry.section, [hit])
    }
    return map
  }, [hits])

  const updateQuery = (value: string) => {
    setQuery(value)
    window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      replaceRoute('search', value.trim() || undefined)
    }, 250)
  }
  useEffect(() => () => window.clearTimeout(debounceRef.current), [])

  const stateCount = useMemo(
    () => [...doc.states.values()].reduce((n, list) => n + list.length, 0),
    [doc],
  )
  const alarmCount = useMemo(
    () => index.filter((e) => e.section === 'alarm').length,
    [index],
  )
  const channelCount = useMemo(
    () => index.filter((e) => e.section === 'channel').length,
    [index],
  )

  return (
    <div className="page page-search">
      <div className="page-head">
        <h1 className="ph-zh">搜索</h1>
        <span className="ph-en">Search</span>
        <span className="ph-extra">{doc.meta.version}</span>
      </div>

      <div className="search-bar">
        <IconSearch size={18} />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => updateQuery(e.target.value)}
          placeholder="搜索状态、报警、参数与变量的名称、描述或表达式…"
          aria-label="全文搜索"
          type="search"
          enterKeyHint="search"
        />
        {query && (
          <button className="search-clear" onClick={() => updateQuery('')} aria-label="清空搜索">
            ✕
          </button>
        )}
      </div>

      {tokens.length === 0 ? (
        <div className="search-empty">
          <p className="se-zh">输入关键词开始检索，多个关键词以空格分隔（须同时命中）</p>
          <p className="se-en">Type keywords to search; separate multiple keywords with spaces</p>
          <div className="search-scope">
            <span><b>{stateCount}</b> 个状态</span>
            <span><b>{alarmCount}</b> 条报警</span>
            <span><b>{channelCount}</b> 个参数变量</span>
          </div>
          <div className="search-examples">
            试试：
            {['超速', 'YawError', 'P_GetRatedPower', '偏航 温度', 'MIO/8'].map((ex) => (
              <button key={ex} onClick={() => updateQuery(ex)}>{ex}</button>
            ))}
          </div>
        </div>
      ) : hits.length === 0 ? (
        <div className="search-empty">
          <p className="se-zh">没有匹配 “{query.trim()}” 的结果</p>
          <p className="se-en">No results — try fewer or different keywords</p>
        </div>
      ) : (
        <div className="search-results">
          <div className="search-summary">
            共 {hits.length} 条结果 <span className="en">results</span>
          </div>
          {SECTION_ORDER.map((section) => (
            <SectionBlock
              key={section}
              section={section}
              hits={grouped.get(section) ?? []}
              tokens={tokens}
            />
          ))}
        </div>
      )}
    </div>
  )
}
