import { useEffect, useMemo, useRef } from 'react'
import type { SymbolsDoc } from '../types'
import { buildGraph } from './model'
import { GraphSim } from './sim'
import { GraphRenderer, type Palette } from './render'

interface Props {
  doc: SymbolsDoc
  machine: string
  lockedState: string | null
  onLockChange: (state: string | null) => void
  /** 侧边栏占用的右侧宽度 / 底部高度（px） */
  insetRight: number
  insetBottom: number
}

function readPalette(el: HTMLElement): Palette {
  const cs = getComputedStyle(el)
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  return {
    bg: v('--md-surface', '#f7f9fc'),
    ink: v('--md-on-surface', '#1b1c1e'),
    inkSoft: v('--md-on-surface-variant', '#5f6368'),
    surface: v('--md-surface-container', '#ffffff'),
    outline: v('--md-outline-variant', '#dadce0'),
    accent: v('--md-primary', '#0b57d0'),
  }
}

/** 每个节点期望占据的世界面积（px²），用于小屏扩展世界尺寸 */
const AREA_PER_NODE = 150 * 150

function worldSize(vw: number, vh: number, nodeCount: number): { w: number; h: number } {
  // 桌面端保持世界=视口；小屏按节点数扩展，保持均匀分布，可平移查看
  if (vw >= 900) return { w: vw, h: vh }
  const need = nodeCount * AREA_PER_NODE
  const have = Math.max(1, vw * vh)
  const scale = Math.min(3, Math.sqrt(need / have))
  if (scale <= 1) return { w: vw, h: vh }
  return { w: Math.round(vw * scale), h: Math.round(vh * scale) }
}

/** 状态机粒子动画图（支持拖动平移查看超出视口的部分） */
export function StateGraph({ doc, machine, lockedState, onLockChange, insetRight, insetBottom }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const simRef = useRef<GraphSim | null>(null)
  const rendererRef = useRef(new GraphRenderer())
  const insetRef = useRef({ right: insetRight, bottom: insetBottom })
  insetRef.current = { right: insetRight, bottom: insetBottom }
  const lockHandlerRef = useRef(onLockChange)
  lockHandlerRef.current = onLockChange

  const graph = useMemo(() => buildGraph(doc, machine), [doc, machine])

  // 图数据变化 → 重建仿真（以真实视口播种，初始即居中）
  useEffect(() => {
    const wrap = wrapRef.current
    const vw = wrap?.clientWidth ?? 800
    const vh = wrap?.clientHeight ?? 600
    const world = worldSize(vw, vh, graph.nodes.length)
    simRef.current = new GraphSim(graph, {
      viewW: vw,
      viewH: vh,
      worldW: world.w,
      worldH: world.h,
      insetR: insetRef.current.right,
      insetB: insetRef.current.bottom,
    })
    // 调试/自动化测试句柄
    if (wrap) (wrap as HTMLDivElement & { __sim?: GraphSim }).__sim = simRef.current
  }, [graph])

  // 外部锁定状态同步到仿真
  useEffect(() => {
    const sim = simRef.current
    if (!sim) return
    if (lockedState === null) {
      sim.unlock()
    } else {
      const idx = graph.byId.get(lockedState)
      if (idx !== undefined && sim.lockedIdx !== idx) sim.lock(idx)
    }
  }, [lockedState, graph])

  // 主循环 + 尺寸监听 + 指针交互（悬停 / 点按锁定 / 拖动平移）
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let palette = readPalette(wrap)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onScheme = () => {
      palette = readPalette(wrap)
    }
    mq.addEventListener?.('change', onScheme)

    let dpr = Math.min(2, window.devicePixelRatio || 1)
    const doResize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      rendererRef.current.resize(w, h)
      const sim = simRef.current
      if (sim) {
        const world = worldSize(w, h, sim.data.nodes.length)
        sim.setLayout({ viewW: w, viewH: h, worldW: world.w, worldH: world.h })
      }
    }
    doResize()
    const ro = new ResizeObserver(doResize)
    ro.observe(wrap)

    // ---- 指针交互 ----
    let pointerDown = false
    let dragging = false
    let downX = 0
    let downY = 0
    let camStartX = 0
    let camStartY = 0
    let downType = 'mouse'

    const toView = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
    }

    const onDown = (ev: PointerEvent) => {
      const sim = simRef.current
      if (!sim) return
      const { x, y } = toView(ev)
      pointerDown = true
      dragging = false
      downX = x
      downY = y
      camStartX = sim.camX
      camStartY = sim.camY
      downType = ev.pointerType
      try {
        canvas.setPointerCapture(ev.pointerId)
      } catch {
        // 合成事件或已释放的指针没有可捕获的 pointerId，忽略
      }
    }

    const onMove = (ev: PointerEvent) => {
      const sim = simRef.current
      if (!sim) return
      const { x, y } = toView(ev)
      sim.setPointer(sim.camX + x, sim.camY + y)
      if (pointerDown) {
        if (!dragging && Math.hypot(x - downX, y - downY) > 7) dragging = true
        if (dragging) {
          sim.camX = camStartX
          sim.camY = camStartY
          sim.panBy(downX - x, downY - y)
          sim.setHover(-1)
          return
        }
      }
      if (ev.pointerType !== 'mouse') return
      const idx = sim.pick(sim.camX + x, sim.camY + y)
      sim.setHover(idx)
      canvas.style.cursor = idx >= 0 ? 'pointer' : 'default'
    }

    const onUp = (ev: PointerEvent) => {
      const sim = simRef.current
      if (!sim) return
      const wasDragging = dragging
      pointerDown = false
      dragging = false
      try {
        canvas.releasePointerCapture(ev.pointerId)
      } catch {
        // 同上：无效 pointerId 时忽略
      }
      if (wasDragging) return
      const { x, y } = toView(ev)
      const idx = sim.pick(sim.camX + x, sim.camY + y, downType === 'touch' ? 24 : 16)
      if (idx < 0) return
      const name = sim.nodeAt(idx).id
      if (sim.mode === 'locked' && sim.lockedIdx === idx) {
        lockHandlerRef.current(null)
      } else {
        lockHandlerRef.current(name)
      }
    }

    const onLeave = () => {
      const sim = simRef.current
      if (!sim) return
      sim.setHover(-1)
      sim.setPointer(-1e9, -1e9)
    }

    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onLeave)
    canvas.addEventListener('pointerleave', onLeave)

    // ---- 动画循环 ----
    let raf = 0
    let last = performance.now()
    let running = true
    const loop = (now: number) => {
      if (!running) return
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now
      const sim = simRef.current
      if (sim) {
        sim.tick(dt)
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        rendererRef.current.draw(ctx, sim, palette, dt)
      }
      raf = requestAnimationFrame(loop)
    }
    const onVisibility = () => {
      if (document.hidden) {
        running = false
        cancelAnimationFrame(raf)
      } else if (!running) {
        running = true
        last = performance.now()
        raf = requestAnimationFrame(loop)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    raf = requestAnimationFrame(loop)

    return () => {
      running = false
      cancelAnimationFrame(raf)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      mq.removeEventListener?.('change', onScheme)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onLeave)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  // 侧边栏 inset 变化 → 更新布局
  useEffect(() => {
    simRef.current?.setLayout({ insetR: insetRight, insetB: insetBottom })
  }, [insetRight, insetBottom])

  return (
    <div ref={wrapRef} className="graph-wrap" aria-label={`${machine} 状态机转换图`}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${machine} 状态机转换图，共 ${graph.nodes.length} 个状态；可在左上角切换为“表”视图用键盘浏览`}
      />
    </div>
  )
}
