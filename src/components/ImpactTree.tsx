import { useMemo, type CSSProperties } from 'react'
import type { SymbolsDoc } from '../types'
import { KIND_LABEL, type ImpactCompanion, type ImpactNode } from '../lib/trace'
import { channelZh } from '../lib/channels'
import { formatCode } from '../lib/format'
import { gotoChannel } from './Expr'
import { TruncScroll } from './TruncScroll'

const NODE_WIDTH = 210
const NODE_HEIGHT = 46
const X_GAP = 340
const Y_GAP = 94
const PADDING = 56

interface LayoutNode {
  id: number
  node: ImpactNode
  x: number
  y: number
  depth: number
}

interface LayoutEdge {
  source: LayoutNode
  target: LayoutNode
  expression: string
}

interface ImpactLayout {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  width: number
  height: number
}

function layoutImpactTree(root: ImpactNode): ImpactLayout {
  const nodes: LayoutNode[] = []
  const edges: LayoutEdge[] = []
  let nextId = 0
  let leafIndex = 0
  let maxDepth = 0

  const visit = (node: ImpactNode, depth: number): LayoutNode => {
    maxDepth = Math.max(maxDepth, depth)
    const children = node.children.map((child) => visit(child, depth + 1))
    const y = children.length
      ? children.reduce((sum, child) => sum + child.y, 0) / children.length
      : PADDING + NODE_HEIGHT / 2 + leafIndex++ * Y_GAP
    const item: LayoutNode = {
      id: nextId++,
      node,
      x: PADDING + NODE_WIDTH / 2 + depth * X_GAP,
      y,
      depth,
    }
    nodes.push(item)
    for (const child of children) {
      edges.push({ source: item, target: child, expression: child.node.viaExpression || '' })
    }
    return item
  }

  visit(root, 0)

  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const item of nodes) {
    minY = Math.min(minY, item.y - NODE_HEIGHT / 2)
    maxY = Math.max(maxY, item.y + NODE_HEIGHT / 2)
    item.node.companionInputs.forEach((_, index) => {
      const position = companionPosition(index, item)
      // Reserve the expanded badge height, not only the collapsed 12 px dot.
      minY = Math.min(minY, position.y - NODE_HEIGHT / 2)
      maxY = Math.max(maxY, position.y + NODE_HEIGHT / 2)
    })
  }

  const shiftY = Math.max(0, PADDING - minY)
  if (shiftY > 0) {
    for (const item of nodes) item.y += shiftY
    maxY += shiftY
  }

  return {
    nodes,
    edges,
    width: PADDING * 2 + NODE_WIDTH + maxDepth * X_GAP,
    height: Math.max(190, maxY + PADDING),
  }
}

function compactExpression(expression: string): string {
  const formatted = formatCode(expression).replace(/\s+/g, ' ').trim()
  return formatted.length > 54 ? `${formatted.slice(0, 52)}…` : formatted
}

function edgePath(source: LayoutNode, target: LayoutNode): string {
  const sx = source.x + NODE_WIDTH / 2
  const sy = source.y
  const tx = target.x - NODE_WIDTH / 2 - 7
  const ty = target.y
  const bend = Math.max(64, (tx - sx) * 0.38)
  return `M ${sx} ${sy} C ${sx + bend} ${sy}, ${tx - bend} ${ty}, ${tx} ${ty}`
}

function companionPosition(index: number, target: LayoutNode) {
  const rank = Math.floor(index / 2) + 1
  const offset = (index % 2 === 0 ? -1 : 1) * rank
  return {
    x: target.x - NODE_WIDTH / 2 - 42 - Math.abs(offset) * 7,
    y: target.y + offset * 34,
  }
}

function kindClass(kind: ImpactNode['kind']): string {
  return `k-${kind}`
}

function ImpactNodeBadge({ item, doc }: { item: LayoutNode; doc: SymbolsDoc }) {
  const { node } = item
  const zh = node.channel ? channelZh(node.channel) : ''
  const label = KIND_LABEL[node.kind]
  const style = {
    left: item.x,
    top: item.y,
  } as CSSProperties
  return (
    <button
      className={`impact-node ${kindClass(node.kind)} ${item.depth === 0 ? 'root' : ''}`}
      style={style}
      onClick={() => gotoChannel(node.name, doc)}
      title={node.name}
    >
      <span className="impact-kind">{label.zh}</span>
      <span className="impact-name">
        <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || node.name} />
        {zh && <TruncScroll className="sl-en" text={node.name} />}
      </span>
      {node.cycle && <span className="impact-flag">成环</span>}
      {node.truncated && <span className="impact-flag">截断</span>}
    </button>
  )
}

function CompanionBadge({
  companion,
  target,
  index,
  doc,
}: {
  companion: ImpactCompanion
  target: LayoutNode
  index: number
  doc: SymbolsDoc
}) {
  const position = companionPosition(index, target)
  const zh = companion.channel ? channelZh(companion.channel) : ''
  const label = KIND_LABEL[companion.kind]
  return (
    <button
      className={`impact-companion ${kindClass(companion.kind)}`}
      style={{ left: position.x, top: position.y }}
      onClick={() => gotoChannel(companion.name, doc)}
      title={companion.name}
      aria-label={`${label.zh} ${zh || companion.name}`}
    >
      <span className="impact-kind">{label.zh}</span>
      <span className="impact-name">
        <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || companion.name} />
        {zh && <TruncScroll className="sl-en" text={companion.name} />}
      </span>
    </button>
  )
}

export function ImpactTree({ root, doc }: { root: ImpactNode; doc: SymbolsDoc }) {
  const layout = useMemo(() => layoutImpactTree(root), [root])
  if (root.children.length === 0) return null

  return (
    <div className="impact-tree-wrap">
      <div className="impact-tree" style={{ width: layout.width, height: layout.height }}>
        <svg className="impact-lines" width={layout.width} height={layout.height} aria-hidden>
          <defs>
            <marker id="impact-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
          {layout.edges.map((edge) => (
            <path
              key={`${edge.source.id}-${edge.target.id}`}
              className={`impact-edge ${kindClass(edge.target.node.kind)}`}
              d={edgePath(edge.source, edge.target)}
              markerEnd="url(#impact-arrow)"
            />
          ))}
          {layout.nodes.flatMap((target) =>
            target.node.companionInputs.map((companion, index) => {
              const position = companionPosition(index, target)
              const tx = target.x - NODE_WIDTH / 2 - 7
              const bend = Math.max(18, (tx - position.x) * 0.5)
              return (
                <path
                  key={`${target.id}-${companion.name}-${index}`}
                  className={`impact-companion-edge ${kindClass(companion.kind)}`}
                  d={`M ${position.x} ${position.y} C ${position.x + bend} ${position.y}, ${tx - bend} ${target.y}, ${tx} ${target.y}`}
                  markerEnd="url(#impact-arrow)"
                />
              )
            }),
          )}
        </svg>

        {layout.edges.map((edge) => {
          if (!edge.expression) return null
          const sx = edge.source.x + NODE_WIDTH / 2
          const tx = edge.target.x - NODE_WIDTH / 2
          return (
            <code
              key={`label-${edge.source.id}-${edge.target.id}`}
              className="impact-expression"
              style={{ left: (sx + tx) / 2, top: (edge.source.y + edge.target.y) / 2 }}
              title={formatCode(edge.expression)}
            >
              {compactExpression(edge.expression)}
            </code>
          )
        })}

        {layout.nodes.map((item) => <ImpactNodeBadge key={item.id} item={item} doc={doc} />)}
        {layout.nodes.flatMap((target) =>
          target.node.companionInputs.map((companion, index) => (
            <CompanionBadge
              key={`${target.id}-${companion.name}-${index}`}
              companion={companion}
              target={target}
              index={index}
              doc={doc}
            />
          )),
        )}
      </div>
    </div>
  )
}
