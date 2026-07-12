import type { StateNode, SymbolsDoc } from '../types'
import { stateZh } from '../lib/zh'

/** 类别 → 颜色组 */
export type ColorGroup =
  | 'danger'
  | 'error'
  | 'warn'
  | 'manual'
  | 'success'
  | 'startup'
  | 'powerup'
  | 'calm'
  | 'neutral'

export function categoryGroup(category: string): ColorGroup {
  if (/Emergency|Safety/i.test(category)) return 'danger'
  if (/Error|Fault|Failure|Watchdog/i.test(category)) return 'error'
  if (/Shutdown|Stop|Halt|Lock/i.test(category)) return 'warn'
  if (/Manual|Local/i.test(category)) return 'manual'
  if (/PowerProduction|Synchronised|Generating|Track|Run/i.test(category)) return 'success'
  if (/StartUp|Synching|Ramp|Batterytest/i.test(category)) return 'startup'
  if (/PowerUp|Init/i.test(category)) return 'powerup'
  if (/Standby|Idle|Waiting|Lull|Unwind|90|Cw|Ccw/i.test(category)) return 'calm'
  return 'neutral'
}

export const GROUP_COLOR: Record<ColorGroup, string> = {
  danger: '#d3302f',
  error: '#c2185b',
  warn: '#e8710a',
  manual: '#8430ce',
  success: '#188038',
  startup: '#00897b',
  powerup: '#00acc1',
  calm: '#1a73e8',
  neutral: '#5f6368',
}

export interface GNode {
  idx: number
  id: string
  zh: string
  category: string
  group: ColorGroup
  color: string
  degree: number
  isUniversal: boolean
  /** 物理状态 */
  x: number
  y: number
  vx: number
  vy: number
  r: number
  phase: number
  /** 0..1 视觉强调度（平滑过渡） */
  emphasis: number
  /** 0..1 淡出度（locked 模式下外围节点） */
  dim: number
}

export interface GEdge {
  s: number
  t: number
  condition: string
  /** 弯曲偏移（双向边错开） */
  bend: number
  selfLoop: boolean
}

export interface GraphData {
  machine: string
  nodes: GNode[]
  edges: GEdge[]
  /** 无向邻接（用于交互聚拢） */
  adj: Map<number, Set<number>>
  byId: Map<string, number>
}

/** 从 symbols 文档构建某状态机的图数据 */
export function buildGraph(doc: SymbolsDoc, machine: string): GraphData {
  const stateNodes: StateNode[] = doc.states.get(machine) ?? []
  const byId = new Map<string, number>()
  const nodes: GNode[] = stateNodes.map((s, idx) => {
    byId.set(s.name, idx)
    return {
      idx,
      id: s.name,
      zh: stateZh(s.name),
      category: s.category,
      group: categoryGroup(s.category),
      color: GROUP_COLOR[categoryGroup(s.category)],
      degree: 0,
      isUniversal: s.isUniversal,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 4,
      phase: Math.random() * Math.PI * 2,
      emphasis: 0,
      dim: 0,
    }
  })

  const edges: GEdge[] = []
  const pairSeen = new Map<string, number>() // "s->t" -> edge index
  for (const s of stateNodes) {
    for (const tr of s.outgoing) {
      const si = byId.get(tr.state)
      const ti = byId.get(tr.next)
      if (si === undefined || ti === undefined) continue
      const key = `${si}->${ti}`
      const existing = pairSeen.get(key)
      if (existing !== undefined) {
        // 同一对状态的多条转换合并展示
        edges[existing].condition += `\n或: ${tr.condition}`
        continue
      }
      pairSeen.set(key, edges.length)
      edges.push({
        s: si,
        t: ti,
        condition: tr.condition,
        bend: 0,
        selfLoop: si === ti,
      })
    }
  }
  // 双向边错开弯曲
  for (const e of edges) {
    if (!e.selfLoop && pairSeen.has(`${e.t}->${e.s}`)) e.bend = 22
  }

  const adj = new Map<number, Set<number>>()
  for (const n of nodes) adj.set(n.idx, new Set())
  for (const e of edges) {
    if (e.selfLoop) continue
    adj.get(e.s)!.add(e.t)
    adj.get(e.t)!.add(e.s)
  }
  for (const n of nodes) {
    n.degree = adj.get(n.idx)!.size
    n.r = n.isUniversal ? 7 : 3.5 + Math.min(5, n.degree * 0.55)
  }

  return { machine, nodes, edges, adj, byId }
}
