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
import { buildTrace, type TraceNode } from './trace'
import { KIND_LABEL } from './channelTypes'
import { CHANNEL_TOKEN_SOURCE, resolveChannelRef } from './channelRefs'
import { channelDescription, channelZh } from './channels'
import { engineeringValueText } from './units'
import { ALARM_CATEGORY_ZH, ALARM_RESET_ZH, RESPONSE_ZH, descZh, machineZh, stateZh } from './zh'
import { normalizeSearchText } from './translations'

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

/* ============ 检修经验参考（按品牌与主题选取注入） ============ */

const EXPERIENCE_COMMON = `通用排查方法：先看报警等级与分类判断严重度；顺着报警条件→中间变量→物理输入逐级核对信号真实性；区分"真故障"（物理量确实越限）与"假报警"（传感器/接线/通讯异常导致的错误读数）；同一时刻多条报警并发时，先找时间最早、等级最高的首发报警，其余多为连锁后果。
复位注意：MR 手动复位的报警须先确认根因排除再复位；频繁自动复位（AT）又反复出现的报警说明工况临界或参数边界不合理，应记录趋势而不是反复复位了事。
参数核对：现场定值与程序表默认值不一致时，先确认是否有正式的定值单支持；擅自放宽保护阈值是重大安全隐患。`

const EXPERIENCE_BACHMANN = `巴赫曼（Bachmann）主控经验：信号异常时按硬件地址定位到模块与端子（如 MIO/21/52 对应图纸设备端口），优先检查端子接线松动、模块通道指示灯与 24V 供电；模块故障可通过交换同型号模块通道验证；CAN 总线设备（变频器、变桨）异常时检查终端电阻与总线波形；看门狗类报警多与程序周期超时或 CPU 负载有关。`

const EXPERIENCE_BECKHOFF = `倍福（Beckhoff/TwinCAT）主控经验：控制器通过 AMS NetId 路由通讯，HMI 连不上先核对 AMS 路由表与防火墙；EtherCAT 总线对接线顺序敏感，模块状态看 TwinCAT 的 Online 状态（OP/SAFEOP/PREOP）；端子模块 LED 闪烁模式可判断通道级故障；程序任务周期（如 100 ms）超限会触发看门狗类故障；CX 控制器断电重启前确认 UPS 状态避免文件系统损坏。`

const EXPERIENCE_TOPICS: Array<{ keywords: string[]; text: string }> = [
  {
    keywords: ['超速', '转速', 'speed', 'rpm', 'overspeed'],
    text: '超速类：先分清软件超速（程序阈值）还是硬件超速（安全链独立继电器）；核对转速来源（编码器/IFM/变频器反馈）是否一致，单一通道跳变多为编码器联轴器打滑、信号线屏蔽不良或供电波动；真实超速须检查变桨系统响应速度与桨叶零位标定。',
  },
  {
    keywords: ['变桨', 'pitch', '桨叶', '顺桨'],
    text: '变桨类：三支桨叶独立驱动，单支异常先交叉对比另外两支的角度/电流/温度；跟随误差大查驱动器使能、电机抱闸与机械卡涩；电池类报警在充放电测试时段高发，注意区分电池老化与充电器故障；变桨通讯错误频发多为滑环或总线接头氧化。',
  },
  {
    keywords: ['偏航', 'yaw', '解缆', '扭缆'],
    text: '偏航类：偏航误差异常先看风向仪是否结冰/卡滞（对比机舱两支风向仪）；偏航动作但位置不变查编码器齿轮啮合；解缆相关报警核对扭缆计数与初始零位；偏航刹车压力不足会导致运行中机舱抖动与方向错误类报警。',
  },
  {
    keywords: ['温度', 'temp', '过热', '冷却', '加热'],
    text: '温度类：温度突跳到极值（如 -50/150℃）通常是 PT100 断线或短路而非真实温度；缓慢爬升才是真实过热，查冷却风扇、滤网堵塞与润滑状态；低温报警注意加热器回路与温控器整定值；核对报警阈值时注意内部单位与显示单位。',
  },
  {
    keywords: ['振动', 'vibration', 'vib', '加速度'],
    text: '振动类：振动报警伴随功率/转速波动才可信，孤立尖峰先查传感器安装座松动；连续超标按频率特征区分叶轮不平衡（1P）、气动不对称（3P）与传动链故障（高频）；冰载工况振动升高属正常保护范畴。',
  },
  {
    keywords: ['电网', '电压', '频率', 'grid', '并网', '断路器', 'lvrt', '穿越'],
    text: '电网类：电网侧报警先区分全场性（多台同时报）还是单台（本机断路器/接触器/互感器问题）；电压不平衡与频率越限多为电网扰动，核对故障录波时间戳；主断路器合闸失败查储能机构与控制回路；LVRT 动作后检查 Crowbar 与直流母线电容状态。',
  },
  {
    keywords: ['安全链', '看门狗', 'watchdog', '急停', 'safety', 'ss'],
    text: '安全链类：安全链是硬件串联回路，动作后逐点测量各节点（急停按钮、超速模块、振动开关、扭缆开关）通断定位断点；看门狗故障区分主控程序超时与安全 PLC 心跳丢失；安全链复位前必须确认现场人员与设备状态。',
  },
  {
    keywords: ['通讯', 'comms', 'comm', '总线', 'can', 'profibus', 'ethercat', '滑环'],
    text: '通讯类：通讯报警看范围——单设备掉线查该设备供电与接头，整段总线异常查干线、终端电阻与屏蔽接地；穿越滑环的通讯（变桨）故障率最高，优先怀疑滑环磨损；间歇性通讯错误记录发生时的偏航/温度工况找规律。',
  },
  {
    keywords: ['液压', 'hydraulic', '油压', '油位', '刹车'],
    text: '液压类：压力建立缓慢查油泵磨损与溢流阀整定；频繁启泵说明系统内漏（蓄能器氮气压力不足最常见）；油位低伴随某执行机构动作异常时沿该回路找外漏点；低温高粘度会引发一过性压力报警。',
  },
]

/** 按问题关键词选取专项检修经验（最多 3 个主题） */
function experienceTopicsFor(question: string): string[] {
  const q = question.toLowerCase()
  return EXPERIENCE_TOPICS.filter((topic) => topic.keywords.some((k) => q.includes(k)))
    .slice(0, 3)
    .map((topic) => topic.text)
}

/** 依据品牌与问题关键词选取检修经验（通用 + 品牌 + 最多 3 个主题） */
export function experienceFor(question: string, doc: SymbolsDoc): string {
  return [
    EXPERIENCE_COMMON,
    doc.meta.brand === 'beckhoff' ? EXPERIENCE_BECKHOFF : EXPERIENCE_BACHMANN,
    ...experienceTopicsFor(question),
  ].join('\n')
}

const SYSTEM_PROMPT = `你是风电机组主控程序与检修专家，熟悉联合动力风机程序表逻辑（巴赫曼与倍福主控）。
请依据用户消息中提供的【领域知识】【程序逻辑上下文】与【检修经验参考】回答问题：
- 用中文回答，使用 Markdown 排版（小标题、列表、代码块）；变量保留英文全名（如 A_GenSpeedTooHigh），不要编造上下文中不存在的变量、地址或数值。
- 先给一句话结论；随后视问题分点说明：触发链路（从报警条件到物理信号）、可能原因、现场检查建议。
- 程序逻辑结论必须以【程序逻辑上下文】为准；现场检查建议可结合【检修经验参考】，但要注明哪些判断来自经验推断而非程序逻辑。
- 引用阈值时注明单位与换算（内部 SI 与显示单位的区别）。
- 上下文不足以支撑的判断，明确说“提供的资料未覆盖”，并说明还需要哪些信息。
- 多轮追问时保持与此前回答一致的变量与结论，除非用户提供了新信息。
- 追问消息中附带的【补充程序逻辑上下文】【补充检修经验参考】与首轮资料同等对待。`

export interface AiEntities {
  channels: string[]
  states: Array<{ machine: string; name: string }>
}

const MAX_CHANNELS = 5
const MAX_STATES = 3
const MAX_CONTEXT_CHARS = 14000
const MAX_EXPR_CHARS = 180
const MAX_TRACE_LINES = 36

/** 实体在上下文中的标识：通道为名称，状态为 “状态机/状态名”（与界面“已注入逻辑”一致） */
const stateKey = (machine: string, name: string): string => `${machine}/${name}`

/**
 * 从问题中定位实体：英文通道名直配 + 索引里的英文/中文名包含匹配。
 * `exclude` 中的实体（如此前轮次已注入的）不计入结果，也不占用数量上限。
 */
export function detectEntities(
  question: string,
  doc: SymbolsDoc,
  index: SearchEntry[],
  exclude: ReadonlySet<string> = new Set(),
): AiEntities {
  const channels = new Set<string>()
  const states: Array<{ machine: string; name: string }> = []
  const seenStates = new Set<string>()

  // 1) 直接写出的通道名（兼容 Get/Set 形式）
  for (const match of question.matchAll(new RegExp(CHANNEL_TOKEN_SOURCE, 'g'))) {
    const name = resolveChannelRef(match[0], doc)
    if (name && !exclude.has(name)) channels.add(name)
  }

  // 2) 索引匹配：问题里包含条目的英文名或中文名
  const lowerQuestion = normalizeSearchText(question)
  for (const entry of index) {
    const titleHit = entry.title.length >= 4 && lowerQuestion.includes(normalizeSearchText(entry.title))
    const zhHit = entry.zh.length >= 3 && lowerQuestion.includes(normalizeSearchText(entry.zh))
    if (!titleHit && !zhHit) continue
    if (entry.section === 'state') {
      const key = stateKey(entry.route[1], entry.route[2])
      if (!seenStates.has(key) && !exclude.has(key)) {
        seenStates.add(key)
        states.push({ machine: entry.route[1], name: entry.route[2] })
      }
    } else if (!exclude.has(entry.title)) {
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

/** 回退检索：英文单词 + 中文两字滑窗，对索引打分取高频命中（跳过 `exclude` 中的实体） */
export function fallbackEntities(
  question: string,
  index: SearchEntry[],
  exclude: ReadonlySet<string> = new Set(),
): AiEntities {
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
    const key = entry.section === 'state' ? stateKey(entry.route[1], entry.route[2]) : entry.title
    if (exclude.has(key)) continue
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

/** 实体 → 上下文块与标识（标识与 detectEntities 的 exclude 键一致） */
function entityContext(entities: AiEntities, doc: SymbolsDoc): { body: string; labels: string[] } {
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
      labels.push(stateKey(machine, name))
    }
  }
  let body = blocks.join('\n\n')
  if (body.length > MAX_CONTEXT_CHARS) {
    body = `${body.slice(0, MAX_CONTEXT_CHARS)}\n…（上下文过长已截断）`
  }
  return { body, labels }
}

const isEmpty = (entities: AiEntities): boolean =>
  entities.channels.length === 0 && entities.states.length === 0

/** 组装一次提问的完整消息（系统提示 + 领域知识 + 实体上下文 + 问题） */
export function buildAiMessages(
  question: string,
  doc: SymbolsDoc,
  index: SearchEntry[],
): AiContextResult {
  let entities = detectEntities(question, doc, index)
  if (isEmpty(entities)) entities = fallbackEntities(question, index)

  const { body, labels } = entityContext(entities, doc)
  const contextBody =
    body ||
    '（未能从问题中定位到具体的报警/变量/状态。请提醒用户给出报警英文名（A_ 开头）、变量名或界面上显示的中文名，以便注入对应逻辑。）'

  const contextText = `程序版本: ${doc.meta.version}${doc.meta.projectName ? `（${doc.meta.projectName}）` : ''}\n主控品牌: ${doc.meta.brand === 'beckhoff' ? '倍福 Beckhoff (TwinCAT)' : '巴赫曼 Bachmann'}\n\n【领域知识】\n${DOMAIN_PRIMER}\n\n【程序逻辑上下文】\n${contextBody}\n\n【检修经验参考】\n${experienceFor(question, doc)}`

  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${contextText}\n\n【用户问题】\n${question}\n\n请基于以上资料作答。` },
  ]
  return { messages, entityLabels: labels, contextText }
}

export interface AiFollowUpResult {
  /** 追问消息正文（有新增资料时在问题前附补充上下文） */
  content: string
  /** 本轮新注入的实体标识 */
  newLabels: string[]
  /** 本轮补充的上下文（无新增时为空串） */
  supplement: string
}

/**
 * 组装追问消息：只补充此前轮次未注入过的实体逻辑与专项检修经验，
 * 避免追问换了报警/变量后模型缺少对应的程序逻辑而凭空作答。
 * 关键词回退检索仅在会话至今尚未注入任何实体时启用，避免追问中的泛化词引入无关实体。
 */
export function buildFollowUpMessage(
  question: string,
  doc: SymbolsDoc,
  index: SearchEntry[],
  injectedLabels: readonly string[],
  injectedContext: string,
): AiFollowUpResult {
  const exclude = new Set(injectedLabels)
  let entities = detectEntities(question, doc, index, exclude)
  if (isEmpty(entities) && injectedLabels.length === 0) {
    entities = fallbackEntities(question, index, exclude)
  }
  const { body, labels } = entityContext(entities, doc)
  const topics = experienceTopicsFor(question).filter((text) => !injectedContext.includes(text))

  const sections: string[] = []
  if (body) sections.push(`【补充程序逻辑上下文】\n${body}`)
  if (topics.length) sections.push(`【补充检修经验参考】\n${topics.join('\n')}`)
  const supplement = sections.join('\n\n')

  return {
    content: supplement ? `${supplement}\n\n【用户追问】\n${question}` : question,
    newLabels: labels,
    supplement,
  }
}
