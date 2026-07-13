import { useState, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import { KIND_LABEL, type TraceNode } from '../lib/trace'
import { composeZh } from '../lib/zh'
import { formatCode } from '../lib/format'
import { gotoChannel } from '../lib/channelNavigation'
import { Expr } from './Expr'
import { TruncScroll } from './TruncScroll'
import { IconChevronDown } from './icons'
import { engineeringValueInfo, engineeringValueText } from '../lib/units'
import { FilterSummary } from './FilterSummary'
import { HardwareAddressSwap } from './HardwareAddress'

/** 通道名去前缀后的中文合成名 */
function channelZh(name: string, doc: SymbolsDoc): string {
  const ch = doc.channelIndex.get(name)
  if (ch?.DisplayNamezh_CN) return ch.DisplayNamezh_CN
  if (ch?.Descriptionzh_CN) return ch.Descriptionzh_CN
  const bare = name.replace(/^[A-Z]{1,3}_/, '')
  return composeZh(bare)
}

function NodeMeta({ node, doc }: { node: TraceNode; doc: SymbolsDoc }) {
  const ch = node.channel
  if (!ch) return <span className="tt-meta miss">未在文件中找到该通道</span>
  const bits: ReactNode[] = []
  const displayValues: string[] = []
  if (node.kind === 'param') {
    bits.push(`默认值 ${engineeringValueText(ch.InitialValue, ch)}`)
    if (ch.Min || ch.Max) bits.push(`范围 ${engineeringValueText(ch.Min || '?', ch)} ~ ${engineeringValueText(ch.Max || '?', ch)}`)
    for (const value of [ch.InitialValue, ch.Min, ch.Max]) {
      const display = engineeringValueInfo(value, ch)?.display
      if (display) displayValues.push(display)
    }
  } else {
    if (node.address) bits.push(<span>巴赫曼地址 <HardwareAddressSwap address={node.address} version={doc.meta.version} /></span>)
    if (ch.FilterType) bits.push('FILTER')
    if (!node.expression && !node.address && ch.InitialValue) bits.push(`初始值 ${ch.InitialValue}`)
  }
  if (bits.length === 0) return null
  return (
    <span className="tt-meta" title={displayValues.length ? `显示单位换算：${displayValues.join(' / ')}` : undefined}>
      {bits.map((bit, index) => (
        <span key={index}>
          {index > 0 && ' · '}
          {bit === 'FILTER' ? <><span>滤波 </span><FilterSummary channel={ch} doc={doc} /></> : bit}
        </span>
      ))}
    </span>
  )
}

function TraceNodeView({ node, doc, depth }: { node: TraceNode; doc: SymbolsDoc; depth: number }) {
  const [open, setOpen] = useState(depth < 2)
  const hasBody = Boolean(node.expression) || node.children.length > 0
  const zh = channelZh(node.name, doc)
  const kind = KIND_LABEL[node.kind]

  return (
    <div className={`tt-node k-${node.kind}`}>
      <div className="tt-head">
        {hasBody ? (
          <button
            className={`tt-toggle ${open ? 'open' : ''}`}
            onClick={() => setOpen(!open)}
            aria-label={open ? '折叠' : '展开'}
          >
            <IconChevronDown size={14} />
          </button>
        ) : (
          <span className="tt-leaf-dot" aria-hidden />
        )}
        <button
          className={`trace-link k-${node.kind}`}
          onClick={() => gotoChannel(node.name, doc)}
          title="查看详情"
        >
          <span className="tt-kind">{kind.zh}</span>
          <span className="trace-name">
            <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || node.name} />
            {zh && <TruncScroll className="sl-en" text={node.name} />}
          </span>
        </button>
      </div>
      <div className="tt-sub">
        <NodeMeta node={node} doc={doc} />
        {node.cycle && <span className="tt-meta miss">已在上游出现（成环，停止展开）</span>}
        {node.truncated && <span className="tt-meta miss">层级过深，已截断</span>}
      </div>
      {open && hasBody && (
        <div className="tt-body">
          {node.expression && (
            <pre className="code-block tt-expr">
              <Expr code={formatCode(node.expression)} doc={doc} />
            </pre>
          )}
          {node.children.map((c, i) => (
            <TraceNodeView key={`${c.name}-${i}`} node={c} doc={doc} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
}

/** 报警信号逐级溯源树（根节点触发条件已在上方展示，此处直接列出上游通道） */
export function TraceTree({ root, doc }: { root: TraceNode; doc: SymbolsDoc }) {
  return (
    <div className="trace-tree">
      {root.children.length === 0 && (
        <p className="ss-desc">触发条件未引用其他通道，无可溯源的上游信号。</p>
      )}
      {root.children.map((c, i) => (
        <TraceNodeView key={`${c.name}-${i}`} node={c} doc={doc} depth={1} />
      ))}
    </div>
  )
}
