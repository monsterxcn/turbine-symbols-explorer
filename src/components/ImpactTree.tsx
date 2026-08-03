import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type WheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import type { SymbolsDoc } from '../types'
import { KIND_LABEL, type ImpactCompanion, type ImpactNode } from '../lib/trace'
import { channelZh } from '../lib/channels'
import { formatCode } from '../lib/format'
import { gotoChannel } from '../lib/channelNavigation'
import { IconActualSize, IconZoomIn, IconZoomOut } from './icons'
import { Expr } from './Expr'
import { FilterSummary } from './FilterSummary'
import { TruncScroll } from './TruncScroll'

const NODE_WIDTH = 210
const NODE_HEIGHT = 46
const X_GAP = 340
const Y_GAP = 94
const PADDING = 56
const MIN_SCALE = 0.4
const MAX_SCALE = 1.8
const SCALE_STEP = 0.1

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

interface ExpressionPopoverPosition {
  left: number
  top: number
  width: number
  maxHeight: number
  below: boolean
}

function ExpressionMarker({
  edge,
  doc,
  mode,
}: {
  edge: LayoutEdge
  doc: SymbolsDoc
  mode: 'impact' | 'trace'
}) {
  const sx = edge.source.x + NODE_WIDTH / 2
  const tx = edge.target.x - NODE_WIDTH / 2
  const y = (edge.source.y + edge.target.y) / 2
  const markerRef = useRef<HTMLSpanElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<ExpressionPopoverPosition | null>(null)
  const filterChannel = mode === 'trace' ? edge.source.node.channel : edge.target.node.channel

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const show = () => {
    cancelClose()
    setOpen(true)
  }

  const hideSoon = () => {
    cancelClose()
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 120)
  }

  const hide = () => {
    cancelClose()
    setOpen(false)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') hide()
  }

  useLayoutEffect(() => {
    if (!open) return
    const updatePosition = () => {
      const marker = markerRef.current
      if (!marker) return
      const rect = marker.getBoundingClientRect()
      const width = Math.min(440, window.innerWidth - 24)
      const center = Math.min(
        window.innerWidth - width / 2 - 12,
        Math.max(width / 2 + 12, rect.left + rect.width / 2),
      )
      const roomAbove = rect.top - 12
      const roomBelow = window.innerHeight - rect.bottom - 12
      const below = roomAbove < 150 && roomBelow > roomAbove
      const availableHeight = below ? roomBelow : roomAbove
      setPosition({
        left: center,
        top: below ? rect.bottom + 8 : rect.top - 8,
        width,
        maxHeight: Math.max(96, Math.min(240, availableHeight - 8)),
        below,
      })
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    document.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      document.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  return (
    <>
      <span
        ref={markerRef}
        className={`impact-expression-marker ${open ? 'open' : ''}`}
        style={{ left: (sx + tx) / 2, top: y }}
        tabIndex={0}
        role="button"
        aria-label="查看连线计算表达式"
        aria-expanded={open}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
        onFocus={show}
        onBlur={hideSoon}
        onKeyDown={handleKeyDown}
      >
        <span className="impact-expression-glyph" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      </span>
      {open && position && createPortal(
        <span
          className={`impact-expression-popover ${position.below ? 'open-below' : 'open-above'}`}
          style={{
            left: position.left,
            top: position.top,
            width: position.width,
            maxHeight: position.maxHeight,
          }}
          onMouseEnter={cancelClose}
          onMouseLeave={hideSoon}
          onFocusCapture={cancelClose}
          onBlurCapture={hideSoon}
          onKeyDown={handleKeyDown}
        >
          <span className="impact-expression-header">
            <span className="impact-expression-title">计算表达式 <small>Expression</small></span>
            {filterChannel?.FilterType && (
              <span className="impact-expression-filter">
                <span className="impact-expression-filter-label">滤波 <small>Filter</small></span>
                <FilterSummary channel={filterChannel} doc={doc} />
              </span>
            )}
          </span>
          <pre className="code-block impact-expression-code">
            <Expr code={formatCode(edge.expression)} doc={doc} />
          </pre>
        </span>,
        document.body,
      )}
    </>
  )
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
        <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || companion.name} measureDelay={240} />
        {zh && <TruncScroll className="sl-en" text={companion.name} measureDelay={240} />}
      </span>
    </button>
  )
}

export function ImpactTree({
  root,
  doc,
  mode = 'impact',
}: {
  root: ImpactNode
  doc: SymbolsDoc
  mode?: 'impact' | 'trace'
}) {
  const layout = useMemo(() => layoutImpactTree(root), [root])
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  const updateScale = useCallback((nextScale: number, anchor?: { x: number; y: number }) => {
    const viewport = viewportRef.current
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(nextScale * 10) / 10))
    if (!viewport || clamped === scale) return

    const rect = viewport.getBoundingClientRect()
    const anchorX = anchor?.x ?? rect.left + viewport.clientWidth / 2
    const anchorY = anchor?.y ?? rect.top + viewport.clientHeight / 2
    const contentX = (viewport.scrollLeft + anchorX - rect.left) / scale
    const contentY = (viewport.scrollTop + anchorY - rect.top) / scale
    setScale(clamped)

    requestAnimationFrame(() => {
      viewport.scrollLeft = contentX * clamped - (anchorX - rect.left)
      viewport.scrollTop = contentY * clamped - (anchorY - rect.top)
    })
  }, [scale])

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    updateScale(scale + (event.deltaY < 0 ? SCALE_STEP : -SCALE_STEP), {
      x: event.clientX,
      y: event.clientY,
    })
  }

  const scaledWidth = layout.width * scale
  const scaledHeight = layout.height * scale
  const graphName = mode === 'trace' ? '信号溯源' : '报警影响路径'
  if (root.children.length === 0) return null

  return (
    <div className={`impact-tree-shell ${mode === 'trace' ? 'trace-graph-shell' : ''}`}>
      <div className="impact-tree-toolbar" aria-label={`${graphName}缩放`}>
        <button
          type="button"
          onClick={() => updateScale(scale - SCALE_STEP)}
          disabled={scale <= MIN_SCALE}
          title="缩小"
          aria-label={`缩小${graphName}`}
        >
          <IconZoomOut />
        </button>
        <button
          type="button"
          className="impact-scale-value"
          onClick={() => updateScale(1)}
          title="恢复 100%"
          aria-label={`恢复原始大小，当前 ${Math.round(scale * 100)}%`}
        >
          <IconActualSize />
          <span>{Math.round(scale * 100)}%</span>
        </button>
        <button
          type="button"
          onClick={() => updateScale(scale + SCALE_STEP)}
          disabled={scale >= MAX_SCALE}
          title="放大"
          aria-label={`放大${graphName}`}
        >
          <IconZoomIn />
        </button>
      </div>
      <div className="impact-tree-wrap" ref={viewportRef} onWheel={handleWheel}>
        <div className="impact-tree-stage" style={{ width: scaledWidth, height: scaledHeight }}>
          <div
            className="impact-tree"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${scale})`,
            }}
          >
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
              return <ExpressionMarker key={`label-${edge.source.id}-${edge.target.id}`} edge={edge} doc={doc} mode={mode} />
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
      </div>
    </div>
  )
}
