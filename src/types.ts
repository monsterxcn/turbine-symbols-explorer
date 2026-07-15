/** 一条状态转换（或入口动作）记录，对应 <States>/<State> 的一行 */
export interface TransitionRow {
  machine: string
  state: string
  category: string
  /** 转换条件；当 next === 'Action' 时为进入该状态时执行的动作语句 */
  condition: string
  next: string
  timeOut?: string
  timeParameter?: string
  timeOutConsequence?: string
  /** 倍福：该转换仅在此 StateFilter 范围内有效（通配转换的生效范围） */
  stateFilter?: string
  displayNameEn?: string
  descriptionEn?: string
  sourceRow?: string
  sourceSheet?: string
}

/** 汇聚后的状态节点（同名 StateName 的多行合并） */
export interface StateNode {
  machine: string
  name: string
  category: string
  displayNameEn?: string
  descriptionEn?: string
  /** 进入该状态时执行的动作（NextState=Action 行的 ExitCondition） */
  entryAction?: string
  /** 出向转换（不含 Action 行） */
  outgoing: TransitionRow[]
  /** 入向转换（哪些状态在何条件下进入本状态） */
  incoming: TransitionRow[]
  timeOut?: string
  timeParameter?: string
  timeOutConsequence?: string
  sourceRow?: string
  sourceSheet?: string
  /** StateName 为 Universal 的通配状态（任意状态均可触发其转换） */
  isUniversal: boolean
}

export interface StateFilterDef {
  name: string
  machine: string
  includedCategories: string[]
  excludedCategories: string[]
  includedStates: string[]
  excludedStates: string[]
  sourceRow?: string
}

export interface MachineInfo {
  name: string
  index: number
  stateCount: number
  transitionCount: number
}

/** <Channel> 原始字段表（字段名 → 文本值） */
export type Channel = Record<string, string>

export interface TranslationEntry {
  id: string
  en: string
  zh: string
}

/** 倍福(TwinCAT)导出特有的控制器元信息 */
export interface BeckhoffMeta {
  amsId: string
  taskName: string
  /** 任务周期（微秒原值） */
  taskCycleTime: string
  hmiAmsId: string
  protocol: string
  algorithmVersion: string
  turbineTypeCode: string
  testCode: string
  customizedParaVersion: string
}

export interface DocMeta {
  version: string
  projectName: string
  projectCode: string
  spreadsheetPath: string
  controllerIp: string
  /** 主控品牌（依据导出文件特征识别） */
  brand: 'bachmann' | 'beckhoff'
  /** 倍福特有元信息（巴赫曼文件为 undefined） */
  beckhoff?: BeckhoffMeta
}

/** 滤波/调度表的一行（倍福 <Tables> 区块） */
export interface SymbolTableRow {
  name: string
  sourceRow?: string
  sourceSheet?: string
  values: Array<{ name: string; value: string }>
}

/** 滤波/调度表（F_ 滤波器、T_ 调度表等） */
export interface SymbolTable {
  name: string
  description: string
  rows: SymbolTableRow[]
}

/** 解析后的 symbols 文档 */
export interface SymbolsDoc {
  meta: DocMeta
  machines: MachineInfo[]
  /** machine -> 状态节点列表 */
  states: Map<string, StateNode[]>
  /** machine -> name -> 节点 */
  stateIndex: Map<string, Map<string, StateNode>>
  transitions: TransitionRow[]
  stateFilters: StateFilterDef[]
  channels: Channel[]
  channelIndex: Map<string, Channel>
  translations: TranslationEntry[]
  /** 滤波/调度表（倍福特有；巴赫曼文件为空数组） */
  tables: SymbolTable[]
  /** 解析过程中的非致命问题 */
  warnings: string[]
}

/** 解析失败信息（面向用户的可读诊断） */
export interface ParseFailure {
  /** 一句话结论 */
  title: string
  /** 详细说明（含原始错误信息） */
  detail?: string
  /** 建议用户检查的位置 */
  suggestions: string[]
}

export type ParseResult =
  | { ok: true; doc: SymbolsDoc }
  | { ok: false; error: ParseFailure }

/** 数据源（内置文件或用户上传） */
export interface DataSource {
  id: string
  /** 简短标签（如版本号） */
  label: string
  /** 原始文件名 */
  fileName: string
  kind: 'builtin' | 'upload'
  /** builtin 时为 fetch 路径 */
  url?: string
  doc?: SymbolsDoc
}
