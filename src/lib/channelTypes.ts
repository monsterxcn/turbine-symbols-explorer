/**
 * 通道前缀分类的唯一来源：
 * - ChannelGroup：按真实前缀细分的 10 类（参数变量页二级菜单、路由前缀）；
 * - ChannelKind：合并 I/O、CI/CO 后的 8 种徽标配色类别（溯源、搜索、表达式链接）。
 */

export type ChannelGroup =
  | 'param'
  | 'input'
  | 'output'
  | 'calcInput'
  | 'calcOutput'
  | 'derived'
  | 'state'
  | 'user'
  | 'alarm'
  | 'other'

export type ChannelKind =
  | 'alarm' // A_
  | 'raw' // I_ / O_ 物理量
  | 'calc' // CI_ / CO_ 运算量
  | 'derived' // D_
  | 'param' // P_
  | 'state' // S_
  | 'user' // UC_
  | 'other'

/** 分组 → 路由前缀与徽标类别（顺序即前缀匹配优先级：CI_/CO_ 先于 I_/O_） */
const GROUPS: ReadonlyArray<{ group: ChannelGroup; prefix: string; kind: ChannelKind }> = [
  { group: 'param', prefix: 'P', kind: 'param' },
  { group: 'calcInput', prefix: 'CI', kind: 'calc' },
  { group: 'calcOutput', prefix: 'CO', kind: 'calc' },
  { group: 'input', prefix: 'I', kind: 'raw' },
  { group: 'output', prefix: 'O', kind: 'raw' },
  { group: 'derived', prefix: 'D', kind: 'derived' },
  { group: 'state', prefix: 'S', kind: 'state' },
  { group: 'user', prefix: 'UC', kind: 'user' },
  { group: 'alarm', prefix: 'A', kind: 'alarm' },
]

const GROUP_PREFIX = new Map<ChannelGroup, string>([...GROUPS.map((g) => [g.group, g.prefix] as const), ['other', 'Other']])
const PREFIX_GROUP = new Map<string, ChannelGroup>([...GROUP_PREFIX].map(([group, prefix]) => [prefix.toUpperCase(), group]))
const GROUP_KIND = new Map<ChannelGroup, ChannelKind>([...GROUPS.map((g) => [g.group, g.kind] as const), ['other', 'other']])

export function channelGroup(name: string): ChannelGroup {
  return GROUPS.find((g) => name.startsWith(`${g.prefix}_`))?.group ?? 'other'
}

export function channelKind(name: string): ChannelKind {
  return GROUP_KIND.get(channelGroup(name))!
}

export function channelGroupPrefix(group: ChannelGroup): string {
  return GROUP_PREFIX.get(group)!
}

export function channelPrefixGroup(prefix: string): ChannelGroup | undefined {
  return PREFIX_GROUP.get(prefix.toUpperCase())
}

/** 参数变量页详情路由段：[前缀, 通道名] */
export function channelRouteSegments(name: string): [string, string] {
  return [channelGroupPrefix(channelGroup(name)), name]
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
