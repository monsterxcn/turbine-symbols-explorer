import type { Channel, SymbolsDoc } from '../types'
import { composeZh, descZh } from './zh'
import { engineeringValueText } from './units'
import { scadaChannelZh } from './translations'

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

export interface ChannelGroupMeta {
  key: ChannelGroup
  zh: string
  en: string
  note: string
  prefixes: string
}

const GROUP_PREFIX: Record<ChannelGroup, string> = {
  param: 'P',
  input: 'I',
  output: 'O',
  calcInput: 'CI',
  calcOutput: 'CO',
  derived: 'D',
  state: 'S',
  user: 'UC',
  alarm: 'A',
  other: 'Other',
}

const PREFIX_GROUP = new Map(
  Object.entries(GROUP_PREFIX).map(([group, prefix]) => [prefix.toUpperCase(), group as ChannelGroup]),
)

export function channelGroupPrefix(group: ChannelGroup): string {
  return GROUP_PREFIX[group]
}

export function channelPrefixGroup(prefix: string): ChannelGroup | undefined {
  return PREFIX_GROUP.get(prefix.toUpperCase())
}

export function channelRouteSegments(name: string): [string, string] {
  return [channelGroupPrefix(channelGroup(name)), name]
}

export const CHANNEL_GROUPS: ChannelGroupMeta[] = [
  { key: 'param', zh: '参数定值', en: 'Parameters', note: '静态定值、范围、单位与修改权限', prefixes: 'P_' },
  { key: 'input', zh: '原始输入', en: 'Raw Inputs', note: '来自巴赫曼模块的物理输入信号', prefixes: 'I_' },
  { key: 'output', zh: '物理输出', en: 'Raw Outputs', note: '输出至巴赫曼模块的物理控制信号', prefixes: 'O_' },
  { key: 'calcInput', zh: '运算输入', en: 'Calculated Inputs', note: '由原始输入换算得到的工程量', prefixes: 'CI_' },
  { key: 'calcOutput', zh: '逻辑输出', en: 'Calculated Outputs', note: '控制逻辑计算并换算至物理输出', prefixes: 'CO_' },
  { key: 'derived', zh: '中间变量', en: 'Derived Variables', note: '表达式、滤波器与逻辑处理中间结果', prefixes: 'D_' },
  { key: 'state', zh: '状态变量', en: 'State Variables', note: '状态机状态字和程序运行状态', prefixes: 'S_' },
  { key: 'user', zh: '用户命令', en: 'User Commands', note: 'HMI、SCADA 与用户控制命令', prefixes: 'UC_' },
  { key: 'alarm', zh: '报警变量', en: 'Alarms', note: '报警条件、等级、复位与生效范围', prefixes: 'A_' },
  { key: 'other', zh: '其他变量', en: 'Other Channels', note: '未归入常用前缀体系的通道', prefixes: 'Other' },
]

export function channelGroup(name: string): ChannelGroup {
  if (name.startsWith('P_')) return 'param'
  if (name.startsWith('CI_')) return 'calcInput'
  if (name.startsWith('CO_')) return 'calcOutput'
  if (name.startsWith('I_')) return 'input'
  if (name.startsWith('O_')) return 'output'
  if (name.startsWith('D_')) return 'derived'
  if (name.startsWith('S_')) return 'state'
  if (name.startsWith('UC_')) return 'user'
  if (name.startsWith('A_')) return 'alarm'
  return 'other'
}

export function channelsInGroup(doc: SymbolsDoc, group: ChannelGroup): Channel[] {
  return doc.channels.filter((channel) => channelGroup(channel.Name ?? '') === group)
}

export function channelZh(channel: Channel): string {
  const name = channel.Name ?? ''
  return (
    scadaChannelZh(channel) ||
    channel.DisplayNamezh_CN ||
    channel.Descriptionzh_CN ||
    composeZh(name.replace(/^[A-Z]{1,3}_/, ''))
  )
}

export function channelDescription(channel: Channel): { zh: string; en: string } {
  const en = channel.Descriptionen_GB || channel.DisplayNameen_GB || ''
  const zh = descZh(en) || channel.Descriptionzh_CN || channel.DisplayNamezh_CN || channelZh(channel)
  return { zh, en }
}

export function channelDisplayNameZh(channel: Channel): string {
  const en = channel.DisplayNameen_GB || channel.Descriptionen_GB || ''
  return scadaChannelZh(channel) || descZh(en) || channel.Descriptionzh_CN || channel.DisplayNamezh_CN || channelZh(channel)
}

export function channelDisplayLocationZh(channel: Channel): string {
  const en = channel.DisplayLocationen_GB || channel.DisplayLocation || ''
  return descZh(en)
}

export function channelSummary(channel: Channel, group: ChannelGroup): string {
  switch (group) {
    case 'param':
      return `${engineeringValueText(channel.InitialValue, channel)}${channel.Min || channel.Max ? ` · ${engineeringValueText(channel.Min || '?', channel)} ~ ${engineeringValueText(channel.Max || '?', channel)}` : ''}`
    case 'input':
    case 'output':
      return channel.BachmannAddress || '未配置硬件地址'
    case 'calcInput':
    case 'calcOutput':
      return channel.IOBachmannAddress || channel.CalibrationExpression || channel.OCalibrationExpression || '—'
    case 'derived':
      return channel.FilterType
        ? `${channel.FilterType}${channel.TimeParameter ? ` (${channel.TimeParameter})` : ''}`
        : channel.Expression || '—'
    case 'alarm':
      return `${channel.AlarmLevel || '—'} · ${channel.AlarmReset || '—'} · ${channel.AlarmCategory || '—'}`
    default:
      return engineeringValueText(channel.InitialValue, channel)
  }
}

const FILTER_ZH: Record<string, string> = {
  LatchOn: '条件成立后锁存为真，直到复位条件满足',
  LatchOff: '条件成立后锁存为假，直到复位条件满足',
  Count: '统计条件成立或边沿出现的次数',
  Accumulate: '对输入值进行累计',
  PosEdge: '检测从假到真的上升沿',
  NegEdge: '检测从真到假的下降沿',
  Diff: '计算当前值与前一采样值的差',
  AbsDiff: '计算当前值与前一采样值差的绝对值',
  UnchangedDuration: '输入保持不变达到指定时间后生效',
  TrueDuration: '条件连续为真达到指定时间后生效',
  TrueOver: '统计时间窗口内条件为真的累计时长',
  LatchPosEdgeT: '锁存上升沿并保持指定时间',
  MovAve: '在指定时间窗口内计算移动平均值',
  RateOfChange: '计算指定时间窗口内的变化率',
  AngularRateOfChange: '按角度周期特性计算变化率',
  DirectionAverage: '对方向角进行周期平均，避免 0/360 度跳变',
  YawErrorAverage: '对偏航误差进行周期平均',
  MinOver: '取指定时间窗口内的最小值',
  MaxOver: '取指定时间窗口内的最大值',
  LookUpTable: '按查表关系将输入映射为输出',
  Wrap: '将数值限制到周期区间内循环换算',
  HysteresisSwitch: '使用不同的开启和关闭条件形成回差，避免临界值抖动',
}

export function describeFilter(filterType: string): string {
  if (!filterType) return ''
  const direct = FILTER_ZH[filterType]
  if (direct) return direct
  const base = filterType.replace(/\(.+\)$/, '')
  return FILTER_ZH[base] || '按 Symbols 中配置的滤波算法处理输入表达式'
}

export function describeExpression(expr: string, doc: SymbolsDoc): string {
  const refs = new Set<string>()
  const re = /\b([A-Z]{1,3})_(?:Get|Set)?([A-Za-z0-9_]+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(expr))) {
    const name = `${match[1]}_${match[2]}`
    if (doc.channelIndex.has(name)) refs.add(name)
  }
  if (refs.size === 0) return '由常量、运算符或内置函数直接计算该变量值'
  const names = [...refs]
  const preview = names.slice(0, 4).join('、')
  return `引用 ${names.length} 个上游通道进行计算：${preview}${names.length > 4 ? ' 等' : ''}`
}
