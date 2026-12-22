import { useId, useMemo, type ReactNode } from 'react'
import type { SymbolsDoc } from '../types'
import type { TraceNode } from '../lib/trace'
import { engineeringValueInfo, engineeringValueText } from '../lib/units'
import { FilterSummary } from './FilterSummary'
import { HardwareAddressSwap } from './HardwareAddress'
import { FlowViewport } from './flow/FlowViewport'
import { ExpressionMarker } from './flow/ExpressionMarker'
import { FlowNode } from './flow/FlowNode'

const SIZES = {
  regular: { width: 210, xGap: 320 },
  compact: { width: 176, xGap: 262 },
}
const NODE_HEIGHT = 46
const Y_GAP = 84
const PADDING = 48
/** 表达式汇合点距节点左边缘的距离 */
const JUNCTION = 28
const MARKER_RADIUS = 10

interface LayoutNode {
  id: number
  node: TraceNode
  x: number
  y: number
  depth: number
  children: LayoutNode[]
}

interface TraceLayout {
  nodes: LayoutNode[]
  root: LayoutNode
  width: number
  height: number
}

/**
 * 反向树布局：报警（根）在最右侧，上游逐级向左展开；
 * 叶子自上而下依次排列，父节点垂直居中于其输入。
 */
function layoutTrace(root: TraceNode, nodeWidth: number, xGap: number): TraceLayout {
  const nodes: LayoutNode[] = []
  let nextId = 0
  let leafIndex = 0
  let maxDepth = 0

  const visit = (node: TraceNode, depth: number): LayoutNode => {
    maxDepth = Math.max(maxDepth, depth)
    const children = node.children.map((child) => visit(child, depth + 1))
    const y = children.length
      ? children.reduce((sum, child) => sum + child.y, 0) / children.length
      : PADDING + NODE_HEIGHT / 2 + leafIndex++ * Y_GAP
    const item: LayoutNode = { id: nextId++, node, x: 0, y, depth, children }
    nodes.push(item)
    return item
  }

  const rootItem = visit(root, 0)
  for (const item of nodes) {
    item.x = PADDING + JUNCTION + nodeWidth / 2 + (maxDepth - item.depth) * xGap
  }
  const maxY = Math.max(...nodes.map((item) => item.y))
  return {
    nodes,
    root: rootItem,
    width: PADDING * 2 + JUNCTION + nodeWidth + maxDepth * xGap,
    height: maxY + NODE_HEIGHT / 2 + PADDING,
  }
}

/** 节点下方的一行说明：参数定值与范围、硬件地址、滤波、初始值等 */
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

/**
 * 报警信号溯源图：从最上游的物理输入、参数开始，向右逐级汇入，箭头最终指向报警。
 * 每个有定义表达式的变量左侧有一个汇合点，悬停 / 聚焦查看表达式；节点下方显示定值或硬件地址。
 */
export function TraceFlow({ root, doc, compact = false }: { root: TraceNode; doc: SymbolsDoc; compact?: boolean }) {
  const { width: nodeWidth, xGap } = compact ? SIZES.compact : SIZES.regular
  const layout = useMemo(() => layoutTrace(root, nodeWidth, xGap), [root, nodeWidth, xGap])
  const arrowId = `trace-arrow-${useId().replace(/:/g, '')}`

  if (root.children.length === 0) {
    return <p className="ss-desc">触发条件未引用其他通道，无可溯源的上游信号。</p>
  }

  const left = (item: LayoutNode) => item.x - nodeWidth / 2
  const right = (item: LayoutNode) => item.x + nodeWidth / 2
  const junctionX = (item: LayoutNode) => left(item) - JUNCTION

  return (
    <FlowViewport
      width={layout.width}
      height={layout.height}
      label="信号溯源"
      align="end"
      focusY={layout.root.y}
      className={`trace-flow ${compact ? 'compact' : ''}`}
    >
      <svg className="impact-lines" width={layout.width} height={layout.height} aria-hidden>
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        {layout.nodes.flatMap((target) => {
          const hasJunction = Boolean(target.node.expression)
          const tx = hasJunction ? junctionX(target) - MARKER_RADIUS : left(target) - 7
          const paths = target.children.map((source) => {
            const sx = right(source)
            const bend = Math.max(28, (tx - sx) * 0.45)
            return (
              <path
                key={`${source.id}-${target.id}`}
                className={`impact-edge k-${source.node.kind}`}
                d={`M ${sx} ${source.y} C ${sx + bend} ${source.y}, ${tx - bend} ${target.y}, ${tx} ${target.y}`}
                markerEnd={hasJunction ? undefined : `url(#${arrowId})`}
              />
            )
          })
          if (hasJunction) {
            paths.push(
              <path
                key={`junction-${target.id}`}
                className="impact-edge trace-junction-edge"
                d={`M ${junctionX(target) + MARKER_RADIUS} ${target.y} L ${left(target) - 7} ${target.y}`}
                markerEnd={`url(#${arrowId})`}
              />,
            )
          }
          return paths
        })}
      </svg>

      {layout.nodes.map((item) =>
        item.node.expression ? (
          <ExpressionMarker
            key={`expr-${item.id}`}
            x={junctionX(item)}
            y={item.y}
            expression={item.node.expression}
            filterChannel={item.node.channel}
            doc={doc}
          />
        ) : null,
      )}

      {layout.nodes.map((item) => (
        <FlowNode
          key={item.id}
          name={item.node.name}
          kind={item.node.kind}
          channel={item.node.channel}
          x={item.x}
          y={item.y}
          root={item.depth === 0}
          cycle={item.node.cycle}
          truncated={item.node.truncated}
          doc={doc}
        />
      ))}

      {layout.nodes.map((item) =>
        item.depth === 0 ? null : (
          <div
            key={`meta-${item.id}`}
            className="trace-flow-meta"
            style={{ left: left(item), top: item.y + NODE_HEIGHT / 2 + 3, width: nodeWidth }}
          >
            <NodeMeta node={item.node} doc={doc} />
          </div>
        ),
      )}
    </FlowViewport>
  )
}
