import { useRef } from 'react'

/**
 * 超宽省略 + 悬浮自动滚动显示：
 * 文本超过容器宽度时以 … 截断；鼠标悬浮时按溢出距离匀速向左滚动展示全文，移开复位。
 */
export function TruncScroll({
  text,
  className,
  measureDelay = 0,
}: {
  text: string
  className?: string
  measureDelay?: number
}) {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<number | null>(null)

  const enter = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      const wrap = wrapRef.current
      const inner = innerRef.current
      if (!wrap || !inner || !wrap.matches(':hover')) return
      const overflow = inner.scrollWidth - wrap.clientWidth
      if (overflow > 4) {
        inner.style.transitionDuration = `${Math.max(500, overflow * 16)}ms`
        inner.style.transform = `translateX(${-overflow}px)`
      } else {
        inner.style.transitionDuration = '0ms'
        inner.style.transform = ''
      }
    }, measureDelay)
  }

  const cancelTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const leave = () => {
    cancelTimer()
    const inner = innerRef.current
    if (inner) {
      inner.style.transitionDuration = '300ms'
      inner.style.transform = ''
    }
  }

  return (
    <span
      className={`ts-wrap ${className ?? ''}`}
      ref={wrapRef}
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      <span className="ts-inner" ref={innerRef}>
        {text}
      </span>
    </span>
  )
}
