/**
 * AI 问答的领域接地（RAG）：
 * 1. 领域知识摘要（依据培训资料与程序表结构提炼）；
 * 2. 从用户问题中定位报警/变量/状态实体（英文名直配 + 中文名匹配 + 关键词回退）；
 * 3. 将实体的定义、触发条件与信号溯源链组装为紧凑上下文注入 prompt。
 * 通用模型不懂风机逻辑没关系——答案所需的事实全部来自注入的 symbols 逻辑。
 */

import type { StateNode, SymbolsDoc } from '../types'
import type { ChatMessage } from './ai'
import type { SearchEntry } from './search'
import { alarmZh } from './alarms'
import { buildTrace, KIND_LABEL, type TraceNode } from './trace'
import { channelDescription, channelZh } from './channels'
import { engineeringValueText } from './units'
import { ALARM_CATEGORY_ZH, ALARM_RESET_ZH, RESPONSE_ZH, descZh, machineZh, stateZh } from './zh'

/** 领域知识摘要（随每次提问注入，让通用模型立即具备风机主控背景） */
export const DOMAIN_PRIMER = `本资料来自联合动力风电机组巴赫曼（Bachmann）主控的程序表 symbols.xml，程序由“通道 Channel”与“状态机 States”构成。
通道前缀：P_参数定值（静态可调）；I_/O_物理输入/输出（带巴赫曼硬件地址）；CI_/CO_运算输入/输出（物理量换算成的工程量）；D_中间变量（表达式或滤波器）；S_状态字；UC_用户/SCADA命令；A_报警。
信号链路：物理信号 I_ → 换算 CI_ → 中间逻辑 D_ → 报警 A_；排查故障沿此链自上而下核对（报警条件→中间量→物理量→硬件接线）。
报警分类 AlarmCategory：Fault=机组故障（设备或系统本身问题）；Normal=运行条件停机（低风速、掉电、解缆等，非故障）；Info=信息提示（不影响运行）；ReqStop=外部请求停机（手动模式、SCADA 指令）。
报警等级 AlarmLevel（也用作状态超时后果）：RL日志记录、RW报警、RI禁止启动、RN正常停机、RG电网停机、RF快速停机、RP变桨停机、RM手动快速停机、RET安全停机、RE紧急停机；越靠后动作越紧急。
复位方式 AlarmReset：MR=手动复位，AT=自动复位。SettlingTime=报警条件需连续成立的秒数（防抖）。StateFilter=报警仅在指定状态集合内生效。
状态机：Controller控制器、Pcs变频器、Yaw偏航、YawDrive偏航驱动、PitchSystem变桨、YawBrake偏航制动等。状态行 NextState=Action 表示进入该状态时执行的动作；StateName=Universal 表示任意状态都可触发的通配转换；TimeOut/TimeOutConsequence 为状态超时时间与超时后果等级。
单位注意：程序内部多用 SI 单位而 HMI 显示单位不同——转速内部 rad/s（显示 rpm，×60/2π）、功率内部 W（显示 kW）、压力内部 Pa（显示 bar）、角度内部 rad（显示 deg）。核对阈值时先确认单位。
滤波器 FilterType 常见：LatchOn/LatchOff 锁存、TrueDuration 条件持续、Count 计数、MovAve 移动平均、RateOfChange 变化率、HysteresisSwitch 回差开关（开/关条件不同防抖动）。
表达式中 X_GetYyy() / X_SetYyy(...) 是对通道 X_Yyy 的读 / 写。
倍福（Beckhoff/TwinCAT）导出的 symbols 变体结构类似，但通道不含表达式、报警触发条件与硬件地址（信号溯源不可用），报警分类另有 Warning警告、EnvStop环境停机、EleStop电气停机、TecStop技术停机。`

const SYSTEM_PROMPT = `你是风电机组主控程序与检修专家，熟悉巴赫曼 PLC 主控的联合动力风机程序表逻辑。
请仅依据用户消息中提供的【领域知识】与【程序逻辑上下文】回答问题：
- 用中文回答，变量保留英文全名（如 A_GenSpeedTooHigh），不要编造上下文中不存在的变量、地址或数值。
- 先给一句话结论；随后视问题分点说明：触发链路（从报警条件到物理信号）、可能原因、现场检查建议。
- 引用阈值时注明单位与换算（内部 SI 与显示单位的区别）。
- 上下文不足以支撑的判断，明确说“提供的资料未覆盖”，并说明还需要哪些信息。`

export interface AiEntities {
  channels: string[]
  states: Array<{ machine: string; name: string }>
}

const MAX_CHANNELS = 5
const MAX_STATES = 3
const MAX_CONTEXT_CHARS = 14000
const MAX_EXPR_CHARS = 180
const MAX_TRACE_LINES = 36

/** 从问题中定位实体：英文通道名直配 + 索引里的英文/中文名包含匹配 */
export function detectEntities(question: string, doc: SymbolsDoc, index: SearchEntry[]): AiEntities {
  const channels = new Set<string>()
  const states: Array<{ machine: string; name: string }> = []
  const seenStates = new Set<string>()

  // 1) 直接写出的通道名（兼容 Get/Set 形式）
  for (const match of question.matchAll(/[A-Z]{1,3}_[A-Za-z0-9_]+/g)) {
    const raw = match[0]
    const name = doc.channelIndex.has(raw) ? raw : raw.replace(/_(Get|Set)(?=[A-Z])/, '_')
    if (doc.channelIndex.has(name)) channels.add(name)
  }

  // 2) 索引匹配：问题里包含条目的英文名或中文名
  const lowerQuestion = question.toLowerCase()
  for (const entry of index) {
    const titleHit = entry.title.length >= 4 && lowerQuestion.includes(entry.title.toLowerCase())
    const zhHit = entry.zh.length >= 3 && question.includes(entry.zh)
    if (!titleHit && !zhHit) continue
    if (entry.section === 'state') {
      const key = `${entry.route[1]}/${entry.route[2]}`
      if (!seenStates.has(key)) {
        seenStates.add(key)
        states.push({ machine: entry.route[1], name: entry.route[2] })
      }
    } else {
      channels.add(entry.title)
    }
  }

  return prioritize({ channels: [...channels], states }, question)
}

/** 报警优先、其次被问题直接点名的通道，并截断数量 */
function prioritize(entities: AiEntities, question: string): AiEntities {
  const rank = (name: string): number => {
    if (name.startsWith('A_')) return 0
    if (question.includes(name)) return 1
    return 2
  }
  return {
    channels: entities.channels
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .slice(0, MAX_CHANNELS),
    states: entities.states.slice(0, MAX_STATES),
  }
}

/** 回退检索：英文单词 + 中文两字滑窗，对索引打分取高频命中 */
export function fallbackEntities(question: string, index: SearchEntry[]): AiEntities {
  const keywords = new Set<string>()
  for (const match of question.matchAll(/[A-Za-z][A-Za-z0-9]{2,}/g)) {
    keywords.add(match[0].toLowerCase())
  }
  for (const match of question.matchAll(/[一-鿿]{2,}/g)) {
    const run = match[0]
    for (let i = 0; i + 2 <= run.length; i += 1) keywords.add(run.slice(i, i + 2))
  }
  if (keywords.size === 0) return { channels: [], states: [] }

  const scored: Array<{ entry: SearchEntry; score: number }> = []
  for (const entry of index) {
    let score = 0
    for (const keyword of keywords) {
      if (entry.haystack.includes(keyword)) score += 1
    }
    if (score >= 2) scored.push({ entry, score })
  }
  scored.sort((a, b) => b.score - a.score)

  const channels: string[] = []
  const states: Array<{ machine: string; name: string }> = []
  for (const { entry } of scored) {
    if (entry.section === 'state') {
      if (states.length < MAX_STATES) states.push({ machine: entry.route[1], name: entry.route[2] })
    } else if (channels.length < MAX_CHANNELS) {
      channels.push(entry.title)
    }
    if (channels.length >= MAX_CHANNELS && states.length >= MAX_STATES) break
  }
  return { channels, states }
}

const trimExpr = (expr: string): string => {
  const compact = expr.replace(/\s+/g, ' ').trim()
  return compact.length > MAX_EXPR_CHARS ? `${compact.slice(0, MAX_EXPR_CHARS)}…` : compact
}

/** 溯源树 → 缩进文本（含地址与参数定值，供模型追因） */
function traceLines(node: TraceNode, depth: number, out: string[]): void {
  if (out.length >= MAX_TRACE_LINES) return
  const indent = '  '.repeat(depth)
  const kindZh = KIND_LABEL[node.kind].zh
  const parts: string[] = [`${indent}- ${node.name}（${kindZh}）`]
  if (node.channel && node.kind === 'param') {
    parts.push(`默认定值 ${engineeringValueText(node.channel.InitialValue, node.channel)}`)
    if (node.channel.Min || node.channel.Max) {
      parts.push(`范围 ${node.channel.Min || '?'}~${node.channel.Max || '?'}`)
    }
  }
  if (node.address) parts.push(`硬件地址 ${node.address}`)
  if (node.expression && node.kind !== 'param') {
    parts.push(`= ${trimExpr(node.expression)}`)
  }
  if (node.cycle) parts.push('（成环截断）')
  if (node.truncated) parts.push('（深度截断）')
  out.push(parts.join(' '))
  for (const child of node.children) traceLines(child, depth + 1, out)
}

/** 单个通道的上下文块：定义 + 报警属性 + 溯源链 */
function channelBlock(doc: SymbolsDoc, name: string): string {
  const channel = doc.channelIndex.get(name)
  if (!channel) return ''
  const lines: string[] = []
  const zh = name.startsWith('A_') ? alarmZh(channel) : channelZh(channel)
  lines.push(`### ${name}${zh ? `（${zh}）` : ''}`)

  const description = channelDescription(channel)
  if (description.zh || description.en) {
    lines.push(`- 描述: ${[description.zh, description.en].filter(Boolean).join(' / ')}`)
  }
  if (channel.DataType) lines.push(`- 数据类型: ${channel.DataType}`)
  if (name.startsWith('A_')) {
    const category = channel.AlarmCategory || ''
    const attrs = [
      category ? `分类 ${category}(${ALARM_CATEGORY_ZH[category]?.zh ?? ''})` : '',
      channel.AlarmLevel ? `等级 ${channel.AlarmLevel}(${RESPONSE_ZH[channel.AlarmLevel] ?? ''})` : '',
      channel.AlarmReset ? `复位 ${channel.AlarmReset}(${ALARM_RESET_ZH[channel.AlarmReset] ?? ''})` : '',
      channel.SettlingTime ? `稳定时间 ${channel.SettlingTime}s` : '',
      channel.StateFilter ? `状态过滤器 ${channel.StateFilter}` : '',
    ].filter(Boolean)
    if (attrs.length) lines.push(`- 报警属性: ${attrs.join('；')}`)
  } else {
    const value = engineeringValueText(channel.InitialValue, channel)
    if (channel.InitialValue) lines.push(`- 初值/定值: ${value}${channel.Min || channel.Max ? `（范围 ${channel.Min || '?'}~${channel.Max || '?'}）` : ''}`)
    if (channel.FilterType) lines.push(`- 滤波: ${channel.FilterType}${channel.TimeParameter ? `（时间参数 ${channel.TimeParameter}）` : ''}`)
    const address = channel.BachmannAddress || channel.IOBachmannAddress
    if (address) lines.push(`- 硬件地址: ${address}`)
  }

  const trace = buildTrace(doc, name)
  if (trace.expression || trace.children.length > 0) {
    lines.push('- 信号溯源（自当前通道向上游展开）:')
    const out: string[] = []
    traceLines(trace, 1, out)
    lines.push(...out)
    if (out.length >= MAX_TRACE_LINES) lines.push('  （溯源过长已截断）')
  }
  return lines.join('\n')
}

const stateLabel = (state: StateNode): string => {
  const zh = stateZh(state.name)
  return `${state.machine}/${state.name}${zh ? `（${zh}）` : ''}`
}

/** 单个状态的上下文块：描述 + 入口动作 + 出入向转换 */
function stateBlock(doc: SymbolsDoc, machine: string, name: string): string {
  const state = doc.stateIndex.get(machine)?.get(name)
  if (!state) return ''
  const lines: string[] = []
  lines.push(`### 状态 ${machineZh(machine)} ${stateLabel(state)}`)
  if (state.descriptionEn) {
    const zh = descZh(state.descriptionEn)
    lines.push(`- 描述: ${[zh, state.descriptionEn].filter(Boolean).join(' / ')}`)
  }
  if (state.entryAction) lines.push(`- 入口动作: ${trimExpr(state.entryAction)}`)
  if (state.timeOut) {
    lines.push(`- 超时: ${state.timeOut}${state.timeParameter ? `（${state.timeParameter}）` : ''}${state.timeOutConsequence ? ` → 后果 ${state.timeOutConsequence}` : ''}`)
  }
  const outgoing = state.outgoing.slice(0, 10)
  if (outgoing.length) {
    lines.push('- 出向转换:')
    for (const t of outgoing) lines.push(`  - 当 ${trimExpr(t.condition)} → ${t.next}`)
    if (state.outgoing.length > outgoing.length) lines.push(`  - （共 ${state.outgoing.length} 条，其余省略）`)
  }
  const incoming = state.incoming.slice(0, 6)
  if (incoming.length) {
    lines.push('- 入向转换:')
    for (const t of incoming) lines.push(`  - 从 ${t.state} 当 ${trimExpr(t.condition)}`)
    if (state.incoming.length > incoming.length) lines.push(`  - （共 ${state.incoming.length} 条，其余省略）`)
  }
  return lines.join('\n')
}

export interface AiContextResult {
  messages: ChatMessage[]
  /** 注入了哪些实体（用于界面提示） */
  entityLabels: string[]
  /** 完整注入的上下文（供用户查看核对） */
  contextText: string
}

/** 组装一次提问的完整消息（系统提示 + 领域知识 + 实体上下文 + 问题） */
export function buildAiMessages(
  question: string,
  doc: SymbolsDoc,
  index: SearchEntry[],
): AiContextResult {
  let entities = detectEntities(question, doc, index)
  if (entities.channels.length === 0 && entities.states.length === 0) {
    entities = fallbackEntities(question, index)
  }

  const blocks: string[] = []
  const labels: string[] = []
  for (const name of entities.channels) {
    const block = channelBlock(doc, name)
    if (block) {
      blocks.push(block)
      labels.push(name)
    }
  }
  for (const { machine, name } of entities.states) {
    const block = stateBlock(doc, machine, name)
    if (block) {
      blocks.push(block)
      labels.push(`${machine}/${name}`)
    }
  }

  let contextBody = blocks.join('\n\n')
  if (contextBody.length > MAX_CONTEXT_CHARS) {
    contextBody = `${contextBody.slice(0, MAX_CONTEXT_CHARS)}\n…（上下文过长已截断）`
  }
  if (!contextBody) {
    contextBody = '（未能从问题中定位到具体的报警/变量/状态。请提醒用户给出报警英文名（A_ 开头）、变量名或界面上显示的中文名，以便注入对应逻辑。）'
  }

  const contextText = `程序版本: ${doc.meta.version}${doc.meta.projectName ? `（${doc.meta.projectName}）` : ''}\n主控品牌: ${doc.meta.brand === 'beckhoff' ? '倍福 Beckhoff (TwinCAT)' : '巴赫曼 Bachmann'}\n\n【领域知识】\n${DOMAIN_PRIMER}\n\n【程序逻辑上下文】\n${contextBody}`

  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${contextText}\n\n【用户问题】\n${question}\n\n请基于以上资料作答。` },
  ]
  return { messages, entityLabels: labels, contextText }
}
