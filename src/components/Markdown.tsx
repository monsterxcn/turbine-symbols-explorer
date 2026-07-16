import { useMemo, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import { channelRouteSegments } from '../lib/channels'
import { buildStateConstIndex, channelKind } from '../lib/trace'

/**
 * AI 回复的轻量 Markdown 渲染（无依赖）：
 * 标题、无序/有序列表、围栏代码块、行内代码、粗体、段落。
 * 文本与代码中的通道名/状态常量渲染为虚线下划线链接，
 * 以新标签页打开对应详情（保留搜索页当前对话不丢失）。
 */

type StateConstIndex = Map<string, { machine: string; state: string }>

/** 引用名 → 站内哈希链接（无法定位时返回 null） */
function refHref(name: string, doc: SymbolsDoc, stateConsts: StateConstIndex): string | null {
  const resolved = doc.channelIndex.has(name)
    ? name
    : (() => {
        const norm = name.replace(/_(Get|Set)(?=[A-Z])/, '_')
        return doc.channelIndex.has(norm) ? norm : null
      })()
  if (resolved) {
    if (channelKind(resolved) === 'alarm') {
      const category = doc.channelIndex.get(resolved)?.AlarmCategory || '未分类'
      return `#/alarms/${encodeURIComponent(category)}/${encodeURIComponent(resolved)}`
    }
    const [prefix, channel] = channelRouteSegments(resolved)
    return `#/params/${encodeURIComponent(prefix)}/${encodeURIComponent(channel)}`
  }
  const st = stateConsts.get(name)
  if (st) return `#/states/${encodeURIComponent(st.machine)}/${encodeURIComponent(st.state)}`
  return null
}

/** 候选引用：X_Yyy 通道（含 Get/Set 形式）或 CamelCase 状态常量 */
const REF_RE = /[A-Z]{1,3}_[A-Za-z0-9_]+|[A-Z][a-z][A-Za-z0-9]*(?:[A-Z][A-Za-z0-9]*)+/g

/** 将文本中的可定位引用替换为新标签页链接 */
function linkify(text: string, doc: SymbolsDoc, stateConsts: StateConstIndex, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const match of text.matchAll(REF_RE)) {
    const name = match[0]
    const href = refHref(name, doc, stateConsts)
    if (!href) continue
    const start = match.index ?? 0
    if (start > last) out.push(text.slice(last, start))
    out.push(
      <a key={`${keyBase}-${i++}`} className="ai-ref" href={href} target="_blank" rel="noopener noreferrer" title="在新标签页中打开详情">
        {name}
      </a>,
    )
    last = start + name.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** 行内格式：`code` 与 **bold**，其余文本做引用链接 */
function renderInline(text: string, doc: SymbolsDoc, stateConsts: StateConstIndex, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  const codeParts = text.split(/(`[^`\n]+`)/)
  codeParts.forEach((part, ci) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      out.push(
        <code key={`${keyBase}-c${ci}`} className="md-code">
          {linkify(part.slice(1, -1), doc, stateConsts, `${keyBase}-c${ci}`)}
        </code>,
      )
      return
    }
    const boldParts = part.split(/(\*\*[^*\n]+\*\*)/)
    boldParts.forEach((seg, bi) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        out.push(
          <b key={`${keyBase}-b${ci}-${bi}`}>{linkify(seg.slice(2, -2), doc, stateConsts, `${keyBase}-b${ci}-${bi}`)}</b>,
        )
      } else if (seg) {
        out.push(...linkify(seg, doc, stateConsts, `${keyBase}-t${ci}-${bi}`))
      }
    })
  })
  return out
}

interface Block {
  type: 'p' | 'h' | 'ul' | 'ol' | 'code'
  level?: number
  lines: string[]
}

/** 按行解析为块结构 */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      const code: string[] = []
      i += 1
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i])
        i += 1
      }
      i += 1 // 跳过收尾 ```
      blocks.push({ type: 'code', lines: code })
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      blocks.push({ type: 'h', level: heading[1].length, lines: [heading[2]] })
      i += 1
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'ul', lines: items })
      continue
    }
    if (/^\s*\d+[.、)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.、)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.、)]\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'ol', lines: items })
      continue
    }
    if (line.trim() === '') {
      i += 1
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() !== '' && !/^\s*(```|#{1,4}\s|[-*]\s|\d+[.、)]\s)/.test(lines[i])) {
      para.push(lines[i])
      i += 1
    }
    blocks.push({ type: 'p', lines: para })
  }
  return blocks
}

export function Markdown({ text, doc }: { text: string; doc: SymbolsDoc }) {
  const stateConsts = useMemo(() => buildStateConstIndex(doc), [doc])
  const blocks = useMemo(() => parseBlocks(text), [text])
  return (
    <div className="md-body">
      {blocks.map((block, bi) => {
        const key = `b${bi}`
        switch (block.type) {
          case 'code':
            return (
              <pre key={key} className="code-block md-pre">
                {linkify(block.lines.join('\n'), doc, stateConsts, key)}
              </pre>
            )
          case 'h': {
            const Tag = (`h${Math.min(6, (block.level ?? 1) + 3)}`) as 'h4' | 'h5' | 'h6'
            return <Tag key={key} className="md-h">{renderInline(block.lines[0], doc, stateConsts, key)}</Tag>
          }
          case 'ul':
            return (
              <ul key={key} className="md-list">
                {block.lines.map((item, li) => (
                  <li key={li}>{renderInline(item, doc, stateConsts, `${key}-${li}`)}</li>
                ))}
              </ul>
            )
          case 'ol':
            return (
              <ol key={key} className="md-list">
                {block.lines.map((item, li) => (
                  <li key={li}>{renderInline(item, doc, stateConsts, `${key}-${li}`)}</li>
                ))}
              </ol>
            )
          default:
            return <p key={key} className="md-p">{renderInline(block.lines.join(' '), doc, stateConsts, key)}</p>
        }
      })}
    </div>
  )
}
