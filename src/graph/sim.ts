import type { GEdge, GNode, GraphData } from './model'

export type SimMode = 'free' | 'locked'

export interface SimLayout {
  /** 视口（画布可见区域）尺寸 */
  viewW: number
  viewH: number
  /** 世界尺寸（小屏时大于视口，可平移查看） */
  worldW: number
  worldH: number
  /** 侧边栏占用的右侧/底部空间（锁定态视觉中心据此偏移） */
  insetR: number
  insetB: number
}

/** 世界边界内边距：顶部避开提示条、底部避开图例 */
const PAD_X = 48
const PAD_TOP = 64
const PAD_BOTTOM = 60

/**
 * 状态图力学仿真。
 * free（预选）：轻柔力导向布局 + 缓慢漂移；悬停时邻居聚拢成环、无关节点被挤向四周。
 * locked（锁定）：锁定节点占据视口（除侧边栏外）视觉中心，直接相关节点均匀分布在圆周，
 * 其余退至视口外围淡出。
 * 世界可大于视口（移动端），由 cam 平移；所有节点坐标均为世界坐标。
 */
export class GraphSim {
  readonly data: GraphData
  layout: SimLayout = { viewW: 800, viewH: 600, worldW: 800, worldH: 600, insetR: 0, insetB: 0 }
  /** 相机（视口左上角的世界坐标） */
  camX = 0
  camY = 0
  mode: SimMode = 'free'
  hoverIdx = -1
  lockedIdx = -1
  /** 指针位置（世界坐标） */
  px = -1e9
  py = -1e9
  private time = 0
  private slots = new Map<number, number>()
  private topologySlots = new Map<number, { nx: number; ny: number }>()
  private reducedMotion: boolean

  constructor(data: GraphData, layout?: Partial<SimLayout>) {
    this.data = data
    this.reducedMotion =
      typeof matchMedia !== 'undefined' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches
    if (layout) this.layout = { ...this.layout, ...layout }
    this.centerCamera()
    this.seedPositions()
  }

  /** 世界中心 */
  private get wcx() {
    return this.layout.worldW / 2
  }
  private get wcy() {
    return this.layout.worldH / 2
  }

  /** 锁定态视觉焦点（视口中心扣除侧边栏，换算为世界坐标；随相机移动） */
  focusX(): number {
    return this.camX + (this.layout.viewW - this.layout.insetR) / 2
  }
  focusY(): number {
    return this.camY + (this.layout.viewH - this.layout.insetB) / 2
  }

  centerCamera() {
    this.camX = Math.max(0, (this.layout.worldW - this.layout.viewW) / 2)
    this.camY = Math.max(0, (this.layout.worldH - this.layout.viewH) / 2)
  }

  panBy(dx: number, dy: number) {
    this.camX = Math.max(0, Math.min(this.layout.worldW - this.layout.viewW, this.camX + dx))
    this.camY = Math.max(0, Math.min(this.layout.worldH - this.layout.viewH, this.camY + dy))
  }

  /** 初始位置：按类别聚簇撒在世界中央，避免开局爆炸/偏移 */
  private seedPositions() {
    const { nodes } = this.data
    const cats = [...new Set(nodes.map((n) => n.category))]
    const catAngle = new Map(cats.map((c, i) => [c, (i / Math.max(1, cats.length)) * Math.PI * 2]))
    const R = Math.min(this.layout.worldW, this.layout.worldH) * 0.3
    for (const n of nodes) {
      const a = (catAngle.get(n.category) ?? 0) + (Math.random() - 0.5) * 0.9
      const r = R * (0.4 + Math.random() * 0.6)
      n.x = this.wcx + Math.cos(a) * r
      n.y = this.wcy + Math.sin(a) * r
      n.vx = 0
      n.vy = 0
    }
    for (let i = 0; i < 60; i++) this.tick(1 / 60)
    this.optimizeTopologySlots()
  }

  private topologyTarget(idx: number): { x: number; y: number } | null {
    const slot = this.topologySlots.get(idx)
    if (!slot) return null
    const innerW = Math.max(1, this.layout.worldW - PAD_X * 2)
    const innerH = Math.max(1, this.layout.worldH - PAD_TOP - PAD_BOTTOM)
    return {
      x: PAD_X + slot.nx * innerW,
      y: PAD_TOP + slot.ny * innerH,
    }
  }

  /**
   * 保留当前散点位置集合，仅交换状态与位置的对应关系，降低全局边交叉。
   * 计算只在载入状态机时执行一次，之后由弱锚点维持拓扑骨架。
   */
  private optimizeTopologySlots() {
    const { nodes } = this.data
    const edges = this.data.edges.filter((edge) => !edge.selfLoop)
    if (nodes.length < 4 || edges.length < 2) return

    const incident = new Map<number, number[]>()
    for (const node of nodes) incident.set(node.idx, [])
    edges.forEach((edge, edgeIdx) => {
      incident.get(edge.s)!.push(edgeIdx)
      incident.get(edge.t)!.push(edgeIdx)
    })

    let seed = 2166136261
    for (const node of nodes) {
      for (let i = 0; i < node.id.length; i++) {
        seed ^= node.id.charCodeAt(i)
        seed = Math.imul(seed, 16777619)
      }
    }
    const random = () => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }

    const edgeLength = (edge: GEdge) => {
      const a = nodes[edge.s]
      const b = nodes[edge.t]
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    const side = (point: GNode, a: GNode, b: GNode) =>
      (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
    const crosses = (first: GEdge, second: GEdge) => {
      if (
        first.s === second.s ||
        first.s === second.t ||
        first.t === second.s ||
        first.t === second.t
      ) return false
      const a = nodes[first.s]
      const b = nodes[first.t]
      const c = nodes[second.s]
      const d = nodes[second.t]
      if (
        Math.max(a.x, b.x) <= Math.min(c.x, d.x) ||
        Math.max(c.x, d.x) <= Math.min(a.x, b.x) ||
        Math.max(a.y, b.y) <= Math.min(c.y, d.y) ||
        Math.max(c.y, d.y) <= Math.min(a.y, b.y)
      ) return false
      return side(a, c, d) * side(b, c, d) < 0 && side(c, a, b) * side(d, a, b) < 0
    }
    const localCost = (affected: number[]) => {
      const affectedSet = new Set(affected)
      let crossingCount = 0
      for (const edgeIdx of affected) {
        for (let otherIdx = 0; otherIdx < edges.length; otherIdx++) {
          if (edgeIdx === otherIdx) continue
          if (affectedSet.has(otherIdx) && otherIdx < edgeIdx) continue
          if (crosses(edges[edgeIdx], edges[otherIdx])) crossingCount++
        }
      }
      const totalLength = affected.reduce((sum, edgeIdx) => sum + edgeLength(edges[edgeIdx]), 0)
      return crossingCount + totalLength / 1200
    }

    const steps = Math.min(12000, Math.max(3500, nodes.length * 75))
    for (let step = 0; step < steps; step++) {
      const firstIdx = Math.floor(random() * nodes.length)
      const secondIdx = Math.floor(random() * nodes.length)
      if (firstIdx === secondIdx) continue
      const first = nodes[firstIdx]
      const second = nodes[secondIdx]
      const affected = [...new Set([...incident.get(first.idx)!, ...incident.get(second.idx)!])]
      const before = localCost(affected)
      const firstX = first.x
      const firstY = first.y
      first.x = second.x
      first.y = second.y
      second.x = firstX
      second.y = firstY
      const after = localCost(affected)
      const progress = step / steps
      const temperature = 1.8 * (1 - progress) + 0.02
      if (after > before && random() >= Math.exp((before - after) / temperature)) {
        const secondX = first.x
        const secondY = first.y
        first.x = second.x
        first.y = second.y
        second.x = secondX
        second.y = secondY
      }
    }

    const innerW = Math.max(1, this.layout.worldW - PAD_X * 2)
    const innerH = Math.max(1, this.layout.worldH - PAD_TOP - PAD_BOTTOM)
    for (const node of nodes) {
      this.topologySlots.set(node.idx, {
        nx: Math.max(0, Math.min(1, (node.x - PAD_X) / innerW)),
        ny: Math.max(0, Math.min(1, (node.y - PAD_TOP) / innerH)),
      })
      node.vx = 0
      node.vy = 0
    }
  }

  setLayout(patch: Partial<SimLayout>) {
    const prev = this.layout
    this.layout = { ...prev, ...patch }
    const worldChanged =
      this.layout.worldW !== prev.worldW || this.layout.worldH !== prev.worldH
    // 收紧相机边界
    this.panBy(0, 0)
    if (worldChanged && this.mode === 'locked') this.assignSlots()
  }

  setPointer(x: number, y: number) {
    this.px = x
    this.py = y
  }

  setHover(idx: number) {
    this.hoverIdx = idx
  }

  lock(idx: number) {
    this.lockedIdx = idx
    this.mode = 'locked'
    this.assignSlots()
  }

  unlock() {
    this.lockedIdx = -1
    this.mode = 'free'
    this.slots.clear()
  }

  neighborsOf(idx: number): Set<number> {
    return this.data.adj.get(idx) ?? new Set()
  }

  /** 环半径（锁定模式，按可用视口尺寸计算） */
  ringRadius(): number {
    const availW = this.layout.viewW - this.layout.insetR
    const availH = this.layout.viewH - this.layout.insetB
    return Math.max(140, Math.min(330, Math.min(availW, availH) * 0.33))
  }

  /**
   * 为锁定节点的邻居分配环上角度：
   * 入向来源排左半弧、出向目标排右半弧（双向关系归右），组内按当前方位排序减少交叉。
   */
  private assignSlots() {
    this.slots.clear()
    if (this.lockedIdx < 0) return
    const locked = this.data.nodes[this.lockedIdx]
    const outSet = new Set<number>()
    const inSet = new Set<number>()
    for (const e of this.data.edges) {
      if (e.selfLoop) continue
      if (e.s === this.lockedIdx) outSet.add(e.t)
      if (e.t === this.lockedIdx) inSet.add(e.s)
    }
    for (const b of [...outSet]) if (inSet.has(b)) inSet.delete(b)
    const rights = [...outSet]
    const lefts = [...inSet]
    const angleOf = (i: number) =>
      Math.atan2(this.data.nodes[i].y - locked.y, this.data.nodes[i].x - locked.x)
    rights.sort((a, b) => angleOf(a) - angleOf(b))
    lefts.sort((a, b) => angleOf(a) - angleOf(b))

    const total = rights.length + lefts.length
    if (total === 0) return
    if (rights.length === 0 || lefts.length === 0) {
      const all = rights.length ? rights : lefts
      all.forEach((idx, i) => {
        this.slots.set(idx, -Math.PI / 2 + (i / all.length) * Math.PI * 2)
      })
      return
    }
    rights.forEach((idx, i) => {
      const t = rights.length === 1 ? 0.5 : i / (rights.length - 1)
      this.slots.set(idx, (-80 + 160 * t) * (Math.PI / 180))
    })
    lefts.forEach((idx, i) => {
      const t = lefts.length === 1 ? 0.5 : i / (lefts.length - 1)
      this.slots.set(idx, (100 + 160 * t) * (Math.PI / 180))
    })
  }

  slotAngle(idx: number): number | undefined {
    return this.slots.get(idx)
  }

  tick(dt: number) {
    const { nodes, edges } = this.data
    const { worldW, worldH, viewW, viewH } = this.layout
    const f = Math.min(2.2, Math.max(0.3, dt * 60))
    this.time += dt
    const hover = this.hoverIdx >= 0 && this.mode === 'free' ? nodes[this.hoverIdx] : null
    const hoverNbrs = hover ? this.neighborsOf(this.hoverIdx) : null
    const locked = this.mode === 'locked' && this.lockedIdx >= 0 ? nodes[this.lockedIdx] : null
    const fx = this.focusX()
    const fy = this.focusY()

    // ---- 成对斥力（截断半径随节点密度自适应，保证松弛后不顶满边界） ----
    const density = Math.sqrt((worldW * worldH) / Math.max(1, nodes.length))
    const cutoff =
      this.mode === 'locked' ? 150 : Math.max(120, Math.min(210, density * 1.35))
    const cutoff2 = cutoff * cutoff
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j]
        let dx = a.x - b.x
        let dy = a.y - b.y
        let d2 = dx * dx + dy * dy
        if (d2 > cutoff2) continue
        if (d2 < 1) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          d2 = dx * dx + dy * dy
        }
        const d = Math.sqrt(d2)
        const push = ((1 - d / cutoff) * (1 - d / cutoff) * 160) / Math.max(d, 12)
        const pfx = dx * push * f
        const pfy = dy * push * f
        a.vx += pfx
        a.vy += pfy
        b.vx -= pfx
        b.vy -= pfy
      }
    }

    // ---- 边弹簧（仅 free 模式） ----
    if (this.mode === 'free') {
      const rest = 128
      for (const e of edges) {
        if (e.selfLoop) continue
        const a = nodes[e.s]
        const b = nodes[e.t]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const d = Math.max(12, Math.hypot(dx, dy))
        const k = ((d - rest) / d) * 0.014 * f
        a.vx += dx * k
        a.vy += dy * k
        b.vx -= dx * k
        b.vy -= dy * k
      }

    }

    for (const n of nodes) {
      const isLockedNode = locked !== null && n.idx === this.lockedIdx

      // ---- 弱向心（世界中心） ----
      if (this.mode === 'free') {
        n.vx += (this.wcx - n.x) * 0.0045 * f
        n.vy += (this.wcy - n.y) * 0.0045 * f
        if (!hover) {
          const target = this.topologyTarget(n.idx)
          if (target) {
            n.vx += (target.x - n.x) * 0.018 * f
            n.vy += (target.y - n.y) * 0.018 * f
          }
        }
        if (!this.reducedMotion && !hover) {
          n.vx += Math.sin(this.time * 0.55 + n.phase) * 0.055 * f
          n.vy += Math.cos(this.time * 0.42 + n.phase * 1.37) * 0.055 * f
        }
      }

      // ---- 悬停整形（free） ----
      if (hover && hoverNbrs) {
        // 聚拢环中心向视口内收敛，避免悬停在边缘时邻居被挤出可视区
        const R1 = 148
        const m = R1 * 0.8
        const hcx = Math.max(this.camX + m, Math.min(this.camX + viewW - m, hover.x))
        const hcy = Math.max(this.camY + m, Math.min(this.camY + viewH - m, hover.y))
        if (n.idx === this.hoverIdx) {
          n.vx += (this.px - n.x) * 0.08 * f
          n.vy += (this.py - n.y) * 0.08 * f
        } else if (hoverNbrs.has(n.idx)) {
          let dx = n.x - hcx
          let dy = n.y - hcy
          const d = Math.hypot(dx, dy) || 1
          dx /= d
          dy /= d
          n.vx += (hcx + dx * R1 - n.x) * 0.075 * f
          n.vy += (hcy + dy * R1 - n.y) * 0.075 * f
        } else {
          const R2 = 330
          const dx = n.x - hover.x
          const dy = n.y - hover.y
          const d = Math.hypot(dx, dy) || 1
          if (d < R2) {
            const push = ((R2 - d) / R2) * 1.7 * f
            n.vx += (dx / d) * push
            n.vy += (dy / d) * push
          }
        }
      }

      // ---- 锁定模式整形 ----
      if (locked) {
        if (isLockedNode) {
          n.x += (fx - n.x) * Math.min(1, dt * 7)
          n.y += (fy - n.y) * Math.min(1, dt * 7)
          n.vx = 0
          n.vy = 0
        } else {
          const slot = this.slots.get(n.idx)
          if (slot !== undefined) {
            const R = this.ringRadius()
            const tx = fx + Math.cos(slot) * R
            const ty = fy + Math.sin(slot) * R
            n.vx += (tx - n.x) * 0.09 * f
            n.vy += (ty - n.y) * 0.09 * f
          } else {
            // 其余节点退至视口外围椭圆（以焦点为中心）
            const dx = n.x - fx
            const dy = n.y - fy
            const a = Math.atan2(dy, dx)
            const rx = Math.max(viewW * 0.55, this.ringRadius() + 150)
            const ry = Math.max(viewH * 0.55, this.ringRadius() + 120)
            const tx = fx + Math.cos(a) * rx
            const ty = fy + Math.sin(a) * ry
            n.vx += (tx - n.x) * 0.035 * f
            n.vy += (ty - n.y) * 0.035 * f
          }
        }
      }

      // ---- 阻尼、限速、积分 ----
      const damp = Math.exp(-dt * (hover || locked ? 5.2 : 3.6))
      n.vx *= damp
      n.vy *= damp
      const vmax = 340
      const v = Math.hypot(n.vx, n.vy)
      if (v > vmax) {
        n.vx = (n.vx / v) * vmax
        n.vy = (n.vy / v) * vmax
      }
      if (!(locked && isLockedNode)) {
        n.x += n.vx * dt
        n.y += n.vy * dt
      }

      // ---- 世界边界软约束（带内边距） ----
      if (this.mode === 'free') {
        if (n.x < PAD_X) n.vx += (PAD_X - n.x) * 1.9 * f
        if (n.x > worldW - PAD_X) n.vx -= (n.x - (worldW - PAD_X)) * 1.9 * f
        if (n.y < PAD_TOP) n.vy += (PAD_TOP - n.y) * 1.9 * f
        if (n.y > worldH - PAD_BOTTOM) n.vy -= (n.y - (worldH - PAD_BOTTOM)) * 1.9 * f
      }
      n.x = Math.max(16, Math.min(worldW - 16, n.x))
      n.y = Math.max(16, Math.min(worldH - 16, n.y))

      // ---- 视觉强调度平滑 ----
      let targetEmph = 0
      let targetDim = 0
      if (hover && hoverNbrs) {
        if (n.idx === this.hoverIdx) targetEmph = 1
        else if (hoverNbrs.has(n.idx)) targetEmph = 0.75
        else targetDim = 0.55
      } else if (locked) {
        if (isLockedNode) targetEmph = 1
        else if (this.slots.has(n.idx)) targetEmph = 0.7
        else targetDim = 0.8
      }
      const lerp = Math.min(1, dt * 8)
      n.emphasis += (targetEmph - n.emphasis) * lerp
      n.dim += (targetDim - n.dim) * lerp
    }
  }

  /** 命中检测（世界坐标）；touch 时用更大判定半径 */
  pick(x: number, y: number, radius = 16): number {
    let best = -1
    let bestD = 1e9
    for (const n of this.data.nodes) {
      const d = Math.hypot(n.x - x, n.y - y)
      const hit = Math.max(radius, n.r + 10)
      if (d < hit && d < bestD) {
        best = n.idx
        bestD = d
      }
    }
    return best
  }

  nodeAt(idx: number) {
    return this.data.nodes[idx]
  }
}
