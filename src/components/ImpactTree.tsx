import { useId, useMemo } from 'react'
import type { SymbolsDoc } from '../types'
import type { ImpactCompanion, ImpactNode } from '../lib/trace'
import { KIND_LABEL } from '../lib/channelTypes'
import { channelZh } from '../lib/channels'
import { gotoChannel } from '../lib/channelNavigation'
import { TruncScroll } from './TruncScroll'
import { FlowViewport } from './flow/FlowViewport'
import { ExpressionMarker } from './flow/ExpressionMarker'
import { FlowNode } from './flow/FlowNode'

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

/**
 * impact：报警影响路径，当前变量为根放在最左列，向右逐级到达报警；
 * trace：信号溯源，报警为根放在最右列，上游逐级向左展开，箭头最终指向报警。
 * 两种模式只有列的方向不同，节点、连线、表达式标记和视口完全相同。
 */
export type FlowMode = 'impact' | 'trace'

interface LayoutEdge {
  /** 箭头起点（上游）与终点（下游），始终从左指向右 */
  source: LayoutNode
  target: LayoutNode
  expression: string
  /** 表达式所属的下游变量（用于显示其滤波设置） */
  owner: LayoutNode
}

interface ImpactLayout {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  root: LayoutNode
  width: number
  height: number
}

function layoutImpactTree(root: ImpactNode, mode: FlowMode): ImpactLayout {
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
    const item: LayoutNode = { id: nextId++, node, x: 0, y, depth }
    nodes.push(item)
    for (const child of children) {
      // 影响路径：父 → 子，表达式属于下游的子节点；溯源：子（上游）→ 父，表达式属于父节点
      const expression = child.node.viaExpression || ''
      edges.push(
        mode === 'trace'
          ? { source: child, target: item, expression, owner: item }
          : { source: item, target: child, expression, owner: child },
      )
    }
    return item
  }

  const rootItem = visit(root, 0)
  for (const item of nodes) {
    const column = mode === 'trace' ? maxDepth - item.depth : item.depth
    item.x = PADDING + NODE_WIDTH / 2 + column * X_GAP
  }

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
    root: rootItem,
    width: PADDING * 2 + NODE_WIDTH + maxDepth * X_GAP,
    height: Math.max(190, maxY + PADDING),
  }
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
        <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || companion.name} measureDelay={240} />
        {zh && <TruncScroll className="sl-en" text={companion.name} measureDelay={240} />}
      </span>
    </button>
  )
}

/** 因果图：报警影响路径（默认）或信号溯源（mode="trace"，根节点为报警、放在最右侧） */
export function ImpactTree({ root, doc, mode = 'impact' }: { root: ImpactNode; doc: SymbolsDoc; mode?: FlowMode }) {
  const layout = useMemo(() => layoutImpactTree(root, mode), [root, mode])
  const arrowId = `impact-arrow-${useId().replace(/:/g, '')}`
  if (root.children.length === 0) return null

  const trace = mode === 'trace'
  return (
    <FlowViewport
      width={layout.width}
      height={layout.height}
      label={trace ? '信号溯源' : '报警影响路径'}
      align={trace ? 'end' : 'start'}
      focusY={trace ? layout.root.y : undefined}
    >
      <svg className="impact-lines" width={layout.width} height={layout.height} aria-hidden>
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        {layout.edges.map((edge) => (
          <path
            key={`${edge.source.id}-${edge.target.id}`}
            className={`impact-edge ${kindClass(edge.target.node.kind)}`}
            d={edgePath(edge.source, edge.target)}
            markerEnd={`url(#${arrowId})`}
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
                markerEnd={`url(#${arrowId})`}
              />
            )
          }),
        )}
      </svg>

      {layout.edges.map((edge) => {
        if (!edge.expression) return null
        return (
          <ExpressionMarker
            key={`label-${edge.source.id}-${edge.target.id}`}
            x={(edge.source.x + NODE_WIDTH / 2 + edge.target.x - NODE_WIDTH / 2) / 2}
            y={(edge.source.y + edge.target.y) / 2}
            expression={edge.expression}
            filterChannel={edge.owner.node.channel}
            doc={doc}
          />
        )
      })}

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
    </FlowViewport>
  )
}
