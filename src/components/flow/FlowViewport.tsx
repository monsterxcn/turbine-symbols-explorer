import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { IconActualSize, IconFullscreen, IconFullscreenExit, IconZoomIn, IconZoomOut } from '../icons'

const MIN_SCALE = 0.4
const MAX_SCALE = 1.8
const SCALE_STEP = 0.1

interface Props {
  /** 画布尺寸（未缩放） */
  width: number
  height: number
  /** 用于按钮无障碍标签，如“报警影响路径”“信号溯源” */
  label: string
  /** 初次显示时水平对齐到起点还是终点（终点 = 最右侧的报警） */
  align?: 'start' | 'end'
  /** 初次显示时垂直居中到的画布坐标 */
  focusY?: number
  className?: string
  children: ReactNode
}

/**
 * 因果图视口：缩放（按钮 / Ctrl+滚轮，以指针为锚点）、滚动、鼠标拖动平移与全屏查看。
 * 报警影响路径与信号溯源共用；全屏时通过 portal 挂到 body，避免被侧栏 transform 限制。
 */
export function FlowViewport({ width, height, label, align = 'start', focusY, className = '', children }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [expanded, setExpanded] = useState(false)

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

  // 初次显示、切换全屏或图变化时按 align / focusY 定位（缩放变化时不重置）。
  // 进入全屏时缩放到能看全整张图（不小于最小缩放），退出时恢复进入前的缩放。
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const scaleBeforeExpand = useRef<number | null>(null)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    let target = scaleRef.current
    if (expanded) {
      scaleBeforeExpand.current ??= scaleRef.current
      const fit = Math.min(1, (viewport.clientWidth - 16) / width, (viewport.clientHeight - 24) / height)
      target = Math.max(MIN_SCALE, Math.floor(fit * 10) / 10)
    } else if (scaleBeforeExpand.current !== null) {
      target = scaleBeforeExpand.current
      scaleBeforeExpand.current = null
    }
    if (target !== scaleRef.current) setScale(target)
    const place = () => {
      if (align === 'end') viewport.scrollLeft = viewport.scrollWidth
      if (focusY !== undefined) viewport.scrollTop = Math.max(0, focusY * target - viewport.clientHeight / 2)
    }
    place()
    const frame = requestAnimationFrame(place)
    return () => cancelAnimationFrame(frame)
  }, [align, focusY, width, height, expanded])

  // 鼠标按住空白处拖动平移（触屏保持原生滚动；按钮、表达式标记与节点说明不触发）
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    if ((event.target as Element).closest('button, [role="button"], .trace-flow-meta')) return
    const viewport = event.currentTarget
    panRef.current = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop }
    viewport.setPointerCapture(event.pointerId)
    viewport.classList.add('panning')
  }
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current
    if (!pan) return
    event.currentTarget.scrollLeft = pan.left - (event.clientX - pan.x)
    event.currentTarget.scrollTop = pan.top - (event.clientY - pan.y)
  }
  const endPan = (event: PointerEvent<HTMLDivElement>) => {
    if (!panRef.current) return
    panRef.current = null
    event.currentTarget.classList.remove('panning')
  }

  // 全屏时 Esc 只退出全屏，不触发页面上的其他 Esc 行为
  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setExpanded(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [expanded])

  const scaledWidth = width * scale
  const scaledHeight = height * scale

  const shell = (
    <div className={`impact-tree-shell ${className} ${expanded ? 'expanded' : ''}`.replace(/\s+/g, ' ').trim()}>
      <div className="impact-tree-toolbar" aria-label={`${label}缩放`}>
        <button
          type="button"
          onClick={() => updateScale(scale - SCALE_STEP)}
          disabled={scale <= MIN_SCALE}
          title="缩小"
          aria-label={`缩小${label}`}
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
          aria-label={`放大${label}`}
        >
          <IconZoomIn />
        </button>
        <button
          type="button"
          className="flow-fullscreen"
          onClick={() => setExpanded(!expanded)}
          title={expanded ? '退出全屏（Esc）' : '全屏查看'}
          aria-label={expanded ? `退出全屏查看${label}` : `全屏查看${label}`}
          aria-pressed={expanded}
        >
          {expanded ? <IconFullscreenExit /> : <IconFullscreen />}
        </button>
      </div>
      <div
        className="impact-tree-wrap"
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div className="impact-tree-stage" style={{ width: scaledWidth, height: scaledHeight }}>
          <div
            className="impact-tree"
            style={{
              width,
              height,
              transform: `scale(${scale})`,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  )

  if (!expanded) return shell
  return (
    <>
      <div className="flow-placeholder">已在全屏中查看{label}</div>
      {createPortal(
        <div
          className="flow-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onClick={(event) => {
            if (event.target === event.currentTarget) setExpanded(false)
          }}
        >
          {shell}
        </div>,
        document.body,
      )}
    </>
  )
}
