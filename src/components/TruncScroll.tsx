import { useRef } from 'react'

/**
 * 超宽省略 + 悬浮自动滚动显示：
 * 文本超过容器宽度时以 … 截断；鼠标悬浮时按溢出距离匀速向左滚动展示全文，移开复位。
 */
export function TruncScroll({ text, className }: { text: string; className?: string }) {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)

  const enter = () => {
    const wrap = wrapRef.current
    const inner = innerRef.current
    if (!wrap || !inner) return
    const overflow = inner.scrollWidth - wrap.clientWidth
    if (overflow > 4) {
      inner.style.transitionDuration = `${Math.max(500, overflow * 16)}ms`
      inner.style.transform = `translateX(${-overflow}px)`
    }
  }

  const leave = () => {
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
