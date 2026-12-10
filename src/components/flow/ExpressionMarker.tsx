import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Channel, SymbolsDoc } from '../../types'
import { formatCode } from '../../lib/format'
import { Expr } from '../Expr'
import { FilterSummary } from '../FilterSummary'

interface ExpressionPopoverPosition {
  left: number
  top: number
  width: number
  maxHeight: number
  below: boolean
}

interface Props {
  /** 标记中心在画布中的坐标 */
  x: number
  y: number
  expression: string
  /** 表达式所属通道（显示其滤波设置） */
  filterChannel?: Channel
  doc: SymbolsDoc
}

/** 连线上的表达式标记：悬停或聚焦时弹出计算表达式（portal 到 body，自动选择上下方向） */
export function ExpressionMarker({ x, y, expression, filterChannel, doc }: Props) {
  const markerRef = useRef<HTMLSpanElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<ExpressionPopoverPosition | null>(null)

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
        style={{ left: x, top: y }}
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
            <Expr code={formatCode(expression)} doc={doc} />
          </pre>
        </span>,
        document.body,
      )}
    </>
  )
}
