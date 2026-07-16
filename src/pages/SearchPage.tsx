import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import {
  buildSearchIndex,
  queryTokens,
  searchEntries,
  snippetAround,
  SECTION_META,
  type SearchEntry,
  type SearchHit,
  type SearchSection,
} from '../lib/search'
import { goto, replaceRoute } from '../lib/router'
import { IconRefresh, IconSearch, IconSparkle, IconUpload } from '../components/icons'
import {
  AiChatPanel,
  AiConfigDialog,
  useAiChat,
  type ChatAttachment,
} from '../components/AiAssistant'

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[query?] */
  params: string[]
}

const SECTION_ORDER: SearchSection[] = ['state', 'alarm', 'channel']
/** 每个分区默认展示的条数，其余折叠 */
const SECTION_LIMIT = 20
/** 附件注入的最大字符数（超出截断） */
const ATTACHMENT_LIMIT = 12000

/* ============ 随机示例关键词 ============ */

const FIXED_EXAMPLES = [
  '超速', '偏航 温度', 'MIO/8', '看门狗', '变桨 电池',
  '解缆', '直流母线', '安全链', '振动', '编码器',
]

const sample = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

const shuffle = <T,>(list: T[]): T[] => {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/** 从真实数据 + 固定池随机抽取示例（每次进入/换一批都不同） */
function pickExamples(index: SearchEntry[]): string[] {
  const picked = new Set<string>()
  const alarms = index.filter((e) => e.section === 'alarm' && e.zh)
  const states = index.filter((e) => e.section === 'state' && e.zh && e.zh.length <= 8)
  const channels = index.filter((e) => e.section === 'channel' && e.title.length <= 22)
  if (alarms.length) picked.add(sample(alarms).zh)
  if (states.length) picked.add(sample(states).zh)
  if (channels.length) picked.add(sample(channels).title)
  for (const example of shuffle(FIXED_EXAMPLES)) {
    if (picked.size >= 5) break
    picked.add(example)
  }
  return shuffle([...picked]).slice(0, 5)
}

/* ============ 命中高亮 ============ */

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
  const tokensKey = tokens.join(' ')
  useEffect(() => setExpanded(false), [tokensKey])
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

/* ============ 搜索页 ============ */

/**
 * 搜索页。路由即状态：#/search/<query>
 * 空查询时搜索框居于页面中部（hero 态）；输入后柔和过渡吸顶。
 * 发送问题后进入 AI 对话模式：输入框加高为多行、支持附件上传与连续追问；
 * 回复做 Markdown 渲染，变量链接新标签页打开，返回时对话不丢失。
 */
export function SearchPage({ doc, params }: Props) {
  const routeQuery = params[0] ?? ''
  const [query, setQuery] = useState(routeQuery)
  const [draft, setDraft] = useState('')
  const [attachment, setAttachment] = useState<ChatAttachment | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef(0)

  const index = useMemo(() => buildSearchIndex(doc), [doc])
  const chat = useAiChat(doc, index)
  const aiMode = chat.active

  // 外部路由变化（前进/后退、数据源切换）时同步输入框
  useEffect(() => {
    setQuery(routeQuery)
  }, [routeQuery])

  // 挂载自动聚焦；全局快捷键（/ 或 Ctrl+K）再次触发时也重新聚焦
  useEffect(() => {
    inputRef.current?.focus()
    const onFocusRequest = () => {
      const target = draftRef.current ?? inputRef.current
      target?.focus()
      if (target instanceof HTMLInputElement) target.select()
    }
    window.addEventListener('pts-search-focus', onFocusRequest)
    return () => window.removeEventListener('pts-search-focus', onFocusRequest)
  }, [])

  // 对话更新时滚到底部
  useEffect(() => {
    if (aiMode && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [aiMode, chat.turns, chat.status])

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

  const [examples, setExamples] = useState<string[]>(() => pickExamples(index))
  useEffect(() => {
    setExamples(pickExamples(index))
  }, [index])

  const updateQuery = (value: string) => {
    setQuery(value)
    window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      replaceRoute('search', value.trim() || undefined)
    }, 250)
  }
  useEffect(() => () => window.clearTimeout(debounceRef.current), [])

  /** 首问：以当前搜索词开启对话 */
  const startAi = () => {
    const question = query.trim()
    if (!question) return
    chat.ask(question, attachment)
    setAttachment(null)
  }

  /** 追问：AI 模式下发送多行输入 */
  const sendDraft = () => {
    const question = draft.trim()
    if (!question && !attachment) return
    chat.ask(question, attachment)
    setDraft('')
    setAttachment(null)
    if (draftRef.current) draftRef.current.style.height = 'auto'
  }

  const closeAi = () => {
    chat.reset()
    setDraft('')
    setAttachment(null)
    window.setTimeout(() => inputRef.current?.focus(), 30)
  }

  const onPickFile = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    try {
      const raw = await file.text()
      const text =
        raw.length > ATTACHMENT_LIMIT
          ? `${raw.slice(0, ATTACHMENT_LIMIT)}\n…（附件过长，已截断，原始 ${raw.length} 字符）`
          : raw
      setAttachment({ name: file.name, text })
    } catch {
      setAttachment(null)
    }
  }

  const stateCount = useMemo(
    () => [...doc.states.values()].reduce((n, list) => n + list.length, 0),
    [doc],
  )
  const alarmCount = useMemo(() => index.filter((e) => e.section === 'alarm').length, [index])
  const channelCount = useMemo(() => index.filter((e) => e.section === 'channel').length, [index])

  const docked = tokens.length > 0 || aiMode

  return (
    <div className="page page-search">
      <div className="page-head">
        <h1 className="ph-zh">搜索</h1>
        <span className="ph-en">Search</span>
        <span className="ph-extra">{doc.meta.version}</span>
      </div>
      <div className={`search-hint-wrap${docked ? ' collapsed' : ''}`}>
        <div className="select-hint">
          按名称、中文、描述或表达式全文检索状态、报警、参数与变量
          <span className="sh-en">Full-text search · press / or Ctrl+K anywhere</span>
        </div>
      </div>

      <div className={`search-body${docked ? ' docked' : ''}`}>
        <div className="search-hero">
          {!aiMode ? (
            <div className="search-bar">
              <IconSearch size={18} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => updateQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') startAi()
                }}
                placeholder="搜索，或输入问题后按 Enter 问 AI…"
                aria-label="全文搜索"
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
              />
              {query && (
                <button className="search-clear" onClick={() => updateQuery('')} aria-label="清空搜索">
                  ✕
                </button>
              )}
            </div>
          ) : (
            <div className="search-bar ai-mode">
              <IconSparkle size={18} className="ai-mode-icon" />
              <div className="ai-input-wrap">
                {attachment && (
                  <span className="ai-attach-chip">
                    📎 {attachment.name}
                    <button onClick={() => setAttachment(null)} aria-label="移除附件">✕</button>
                  </span>
                )}
                <textarea
                  ref={draftRef}
                  value={draft}
                  rows={1}
                  onChange={(e) => {
                    setDraft(e.target.value)
                    e.target.style.height = 'auto'
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 132)}px`
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      sendDraft()
                    }
                  }}
                  placeholder="继续追问，或补充故障数据与现象…（Shift+Enter 换行）"
                  aria-label="向 AI 追问"
                  spellCheck={false}
                />
              </div>
              <button
                className="ai-tool-btn"
                onClick={() => fileRef.current?.click()}
                title="上传附件（故障记录、日志等文本文件）"
                aria-label="上传附件"
              >
                <IconUpload size={17} />
              </button>
              <button
                className="ai-send-btn"
                onClick={sendDraft}
                disabled={chat.status === 'running' || (!draft.trim() && !attachment)}
                title="发送"
                aria-label="发送"
              >
                <IconSparkle size={16} />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.log,.csv,.md,.json,.xml"
                hidden
                onChange={(e) => {
                  void onPickFile(e.target.files)
                  e.target.value = ''
                }}
              />
            </div>
          )}
          <div className={`search-ai-row${docked && !aiMode && query.trim() ? ' visible' : ''}`}>
            <button className="ai-ask" onClick={startAi}>
              <IconSparkle size={15} />
              问 AI：<b>{query.trim()}</b>
            </button>
          </div>
        </div>

        <div className="search-scroll-area">
          <div className="search-fade" aria-hidden />
          <div className="search-scroll" ref={scrollRef}>
            {aiMode ? (
              <AiChatPanel
                doc={doc}
                chat={chat}
                onClose={closeAi}
                onOpenConfig={() => setConfigOpen(true)}
              />
            ) : tokens.length === 0 ? (
              <div className="search-empty">
                <div className="search-scope">
                  <span><b>{stateCount}</b> 个状态</span>
                  <span><b>{alarmCount}</b> 条报警</span>
                  <span><b>{channelCount}</b> 个参数变量</span>
                </div>
                <div className="search-examples">
                  试试：
                  {examples.map((example) => (
                    <button key={example} onClick={() => updateQuery(example)}>{example}</button>
                  ))}
                  <button
                    className="examples-shuffle"
                    onClick={() => setExamples(pickExamples(index))}
                    aria-label="换一批示例"
                    title="换一批"
                  >
                    <IconRefresh size={14} />
                  </button>
                </div>
                <p className="se-tip">
                  也可以直接输入一个问题（如“发电机超速为什么触发”），按 Enter 让 AI 结合程序逻辑与检修经验解读
                </p>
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
        </div>
      </div>

      {configOpen && <AiConfigDialog onClose={() => setConfigOpen(false)} />}
    </div>
  )
}
