import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronLeft, IconChevronRight } from './icons'

export interface DockItem {
  key: string
  zh: string
  en?: string
  meta?: string
  /** 选择阶段卡片上的一行说明（吸顶后隐藏） */
  desc?: string
}

interface Props {
  items: DockItem[]
  /** 选中项；null 表示处于居中卡片选择阶段 */
  selected: string | null
  onSelect: (key: string) => void
}

/**
 * 二级菜单：选择阶段为居中大卡片；选中后以 FLIP 动画吸附为
 * 导航栏下方的吸顶标签条。状态逻辑页与报警逻辑页共用。
 */
export function DockingMenu({ items, selected, onSelect }: Props) {
  const cardRefs = useRef(new Map<string, HTMLButtonElement>())
  const pendingFlip = useRef<Map<string, DOMRect> | null>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })
  const docked = selected !== null

  const choose = useCallback(
    (key: string) => {
      if (!docked) {
        const rects = new Map<string, DOMRect>()
        for (const [k, el] of cardRefs.current) rects.set(k, el.getBoundingClientRect())
        pendingFlip.current = rects
      }
      onSelect(key)
    },
    [docked, onSelect],
  )

  // FLIP：布局切换后先应用反向位移，再释放到新位置
  useLayoutEffect(() => {
    const first = pendingFlip.current
    if (!first) return
    pendingFlip.current = null
    const anims: Array<() => void> = []
    for (const [key, el] of cardRefs.current) {
      const from = first.get(key)
      if (!from) continue
      const to = el.getBoundingClientRect()
      const dx = from.left + from.width / 2 - (to.left + to.width / 2)
      const dy = from.top + from.height / 2 - (to.top + to.height / 2)
      const sx = from.width / Math.max(1, to.width)
      const sy = from.height / Math.max(1, to.height)
      el.classList.add('flipping')
      el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
      el.style.transformOrigin = 'center'
      anims.push(() => {
        el.classList.remove('flipping')
        el.style.transition = 'transform 0.42s cubic-bezier(0.2, 0, 0, 1)'
        el.style.transform = ''
        window.setTimeout(() => {
          el.style.transition = ''
        }, 460)
      })
    }
    requestAnimationFrame(() => requestAnimationFrame(() => anims.forEach((f) => f())))
  }, [selected])

  const updateOverflow = useCallback(() => {
    const track = trackRef.current
    if (!track) return
    const max = track.scrollWidth - track.clientWidth
    setOverflow({ left: track.scrollLeft > 2, right: max - track.scrollLeft > 2 })
  }, [])

  useEffect(() => {
    if (!docked) return
    const track = trackRef.current
    if (!track) return
    updateOverflow()
    const observer = new ResizeObserver(updateOverflow)
    observer.observe(track)
    for (const child of track.children) observer.observe(child)
    return () => observer.disconnect()
  }, [docked, items, updateOverflow])

  const scroll = (direction: -1 | 1) => {
    const track = trackRef.current
    if (!track) return
    track.scrollBy({ left: direction * Math.max(220, track.clientWidth * 0.65), behavior: 'smooth' })
  }

  const cardNodes = items.map((it) => (
    <button
      key={it.key}
      role="tab"
      aria-selected={selected === it.key}
      className={`machine-card ${selected === it.key ? 'active' : ''}`}
      ref={(el) => {
        if (el) cardRefs.current.set(it.key, el)
        else cardRefs.current.delete(it.key)
      }}
      onClick={() => choose(it.key)}
    >
      <span className="mc-zh">{it.zh}</span>
      {it.en && <span className="mc-en">{it.en}</span>}
      {it.desc && <span className="mc-desc">{it.desc}</span>}
      {it.meta && <span className="mc-meta">{it.meta}</span>}
    </button>
  ))

  const cards = (
    <div
      ref={trackRef}
      className={`machine-menu ${docked ? 'docked' : 'select'}`}
      role="tablist"
      onScroll={docked ? updateOverflow : undefined}
    >
      {docked ? <div className="machine-menu-content">{cardNodes}</div> : cardNodes}
    </div>
  )

  if (!docked) return cards
  return (
    <div className="machine-menu-shell">
      {cards}
      {overflow.left && (
        <button className="menu-scroll-control left" onClick={() => scroll(-1)} aria-label="向左查看更多分类">
          <IconChevronLeft size={18} />
        </button>
      )}
      {overflow.right && (
        <button className="menu-scroll-control right" onClick={() => scroll(1)} aria-label="向右查看更多分类">
          <IconChevronRight size={18} />
        </button>
      )}
    </div>
  )
}
