import type { Channel, SymbolsDoc } from '../types'

/** 通道前缀 → 种类 */
export type ChannelKind =
  | 'alarm' // A_
  | 'raw' // I_ / O_ 物理量
  | 'calc' // CI_ / CO_ 运算量
  | 'derived' // D_
  | 'param' // P_
  | 'state' // S_
  | 'user' // UC_
  | 'other'

export function channelKind(name: string): ChannelKind {
  if (name.startsWith('A_')) return 'alarm'
  if (name.startsWith('I_') || name.startsWith('O_')) return 'raw'
  if (name.startsWith('CI_') || name.startsWith('CO_')) return 'calc'
  if (name.startsWith('D_')) return 'derived'
  if (name.startsWith('P_')) return 'param'
  if (name.startsWith('S_')) return 'state'
  if (name.startsWith('UC_')) return 'user'
  return 'other'
}

export const KIND_LABEL: Record<ChannelKind, { zh: string; en: string }> = {
  alarm: { zh: '报警', en: 'Alarm' },
  raw: { zh: '物理量', en: 'Raw IO' },
  calc: { zh: '运算量', en: 'Calc IO' },
  derived: { zh: '中间变量', en: 'Derived' },
  param: { zh: '参数', en: 'Param' },
  state: { zh: '状态字', en: 'State' },
  user: { zh: '用户命令', en: 'User Cmd' },
  other: { zh: '变量', en: 'Channel' },
}

/**
 * 从表达式中提取引用的通道名。
 * `X_GetYyy()` / `X_SetYyy(...)` → `X_Yyy`；也兼容直接写通道名的场合。
 */
export function extractRefs(expr: string | undefined, doc: SymbolsDoc): string[] {
  if (!expr) return []
  const found = new Set<string>()
  const re = /\b([A-Z]{1,3})_(Get|Set)?([A-Za-z0-9_]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(expr))) {
    const name = `${m[1]}_${m[3]}`
    if (doc.channelIndex.has(name)) found.add(name)
    else {
      // 无 Get/Set 直写形式
      const raw = `${m[1]}_${m[2] ?? ''}${m[3]}`
      if (doc.channelIndex.has(raw)) found.add(raw)
    }
  }
  return [...found]
}

/** 取得通道自身的定义表达式（用于继续向上游溯源） */
export function definingExpression(ch: Channel): { label: string; expr: string } | null {
  const name = ch.Name ?? ''
  if (name.startsWith('A_') && ch.AlarmCondition)
    return { label: '触发条件 AlarmCondition', expr: ch.AlarmCondition }
  if (ch.Expression) return { label: '表达式 Expression', expr: ch.Expression }
  if (ch.CalibrationExpression)
    return { label: '换算/逻辑 CalibrationExpression', expr: ch.CalibrationExpression }
  if (ch.OCalibrationExpression)
    return { label: '输出表达式 OCalibrationExpression', expr: ch.OCalibrationExpression }
  return null
}

export interface TraceNode {
  name: string
  kind: ChannelKind
  channel?: Channel
  /** 本通道的定义表达式（若有） */
  expression?: string
  expressionLabel?: string
  /** 溯源到的硬件地址（I_/O_ 的 BachmannAddress 或 CI_/CO_ 的 IOBachmannAddress） */
  address?: string
  children: TraceNode[]
  /** 已在祖先出现（成环截断） */
  cycle?: boolean
  /** 超过深度限制截断 */
  truncated?: boolean
}

export interface ImpactNode {
  name: string
  kind: ChannelKind
  channel?: Channel
  /** 从父节点到当前节点所采用的定义表达式 */
  viaExpression?: string
  /** 与父节点共同参与当前节点计算、但不属于主因果链的输入 */
  companionInputs: ImpactCompanion[]
  children: ImpactNode[]
  cycle?: boolean
  truncated?: boolean
}

export interface ImpactCompanion {
  name: string
  kind: ChannelKind
  channel?: Channel
}

const MAX_DEPTH = 7

/**
 * 从某通道出发构建上游溯源树：
 * 报警 → 中间变量/运算量（表达式）→ 物理输入（巴赫曼地址）/ 参数（默认值）。
 */
export function buildTrace(doc: SymbolsDoc, rootName: string): TraceNode {
  const build = (name: string, path: Set<string>, depth: number): TraceNode => {
    const ch = doc.channelIndex.get(name)
    const kind = channelKind(name)
    const node: TraceNode = { name, kind, channel: ch, children: [] }
    if (!ch) return node
    node.address = ch.BachmannAddress || ch.IOBachmannAddress || undefined
    const def = definingExpression(ch)
    if (!def) return node
    node.expression = def.expr
    node.expressionLabel = def.label
    if (path.has(name)) {
      node.cycle = true
      return node
    }
    if (depth >= MAX_DEPTH) {
      node.truncated = true
      return node
    }
    const nextPath = new Set(path)
    nextPath.add(name)
    for (const ref of extractRefs(def.expr, doc)) {
      if (ref === name) continue
      node.children.push(build(ref, nextPath, depth + 1))
    }
    // 参数排在后面、物理量其次，逻辑量在前，阅读顺序更自然
    const order: Record<ChannelKind, number> = {
      alarm: 0,
      derived: 1,
      calc: 2,
      state: 3,
      user: 4,
      other: 5,
      raw: 6,
      param: 7,
    }
    node.children.sort((a, b) => order[a.kind] - order[b.kind])
    return node
  }
  return build(rootName, new Set(), 0)
}

/** 构建反向引用图，只保留最终能够到达 A_ 报警通道的下游路径。 */
export function buildAlarmImpact(doc: SymbolsDoc, rootName: string): ImpactNode {
  const downstream = new Map<string, Map<string, string>>()
  const impactExpressions = (channel: Channel): string[] => [
    channel.AlarmCondition,
    channel.Expression,
    channel.CalibrationExpression,
    channel.OCalibrationExpression,
    channel.HysteresisSwitchOnCondition,
    channel.HysteresisSwitchOffCondition,
  ].filter((value): value is string => Boolean(value))

  for (const channel of doc.channels) {
    const name = channel.Name
    if (!name) continue
    for (const expression of impactExpressions(channel)) {
      for (const ref of extractRefs(expression, doc)) {
        let targets = downstream.get(ref)
        if (!targets) {
          targets = new Map()
          downstream.set(ref, targets)
        }
        const previous = targets.get(name)
        if (!previous) targets.set(name, expression)
        else if (!previous.includes(expression)) targets.set(name, `${previous}\n或: ${expression}`)
      }
    }
  }

  const reachMemo = new Map<string, boolean>()
  const canReachAlarm = (name: string, visiting: Set<string>): boolean => {
    if (name.startsWith('A_')) return true
    const cached = reachMemo.get(name)
    if (cached !== undefined) return cached
    if (visiting.has(name)) return false
    const nextVisiting = new Set(visiting)
    nextVisiting.add(name)
    const reaches = [...(downstream.get(name)?.keys() ?? [])].some((next) => canReachAlarm(next, nextVisiting))
    reachMemo.set(name, reaches)
    return reaches
  }

  const build = (
    name: string,
    path: Set<string>,
    depth: number,
    viaExpression?: string,
    sourceName?: string,
  ): ImpactNode => {
    const companionInputs = viaExpression
      ? extractRefs(viaExpression, doc)
          .filter((ref) => ref !== sourceName && ref !== name)
          .map((ref) => ({
            name: ref,
            kind: channelKind(ref),
            channel: doc.channelIndex.get(ref),
          }))
      : []
    const node: ImpactNode = {
      name,
      kind: channelKind(name),
      channel: doc.channelIndex.get(name),
      viaExpression,
      companionInputs,
      children: [],
    }
    // 报警是影响路径的最终结果，不再继续追踪“哪些变量又引用了该报警”。
    if (name.startsWith('A_')) return node
    if (path.has(name)) {
      node.cycle = true
      return node
    }
    if (depth >= MAX_DEPTH) {
      node.truncated = true
      return node
    }
    const nextPath = new Set(path)
    nextPath.add(name)
    const nextEntries = [...(downstream.get(name)?.entries() ?? [])]
      .filter(([next]) => canReachAlarm(next, new Set()))
      .sort(([a], [b]) => {
        const aAlarm = a.startsWith('A_') ? 0 : 1
        const bAlarm = b.startsWith('A_') ? 0 : 1
        return aAlarm - bAlarm || a.localeCompare(b)
      })
    node.children = nextEntries.map(([next, expression]) =>
      build(next, nextPath, depth + 1, expression, name),
    )
    return node
  }

  return build(rootName, new Set(), 0)
}

/** 状态常量（如 PitchSystemPowerUp）→ {machine, state}，用于表达式内跳转 */
export function buildStateConstIndex(doc: SymbolsDoc): Map<string, { machine: string; state: string }> {
  const map = new Map<string, { machine: string; state: string }>()
  for (const [machine, idx] of doc.stateIndex) {
    for (const name of idx.keys()) {
      map.set(`${machine}${name}`, { machine, state: name })
    }
  }
  return map
}
