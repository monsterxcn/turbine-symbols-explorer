import type {
  Channel,
  MachineInfo,
  ParseFailure,
  ParseResult,
  StateFilterDef,
  StateNode,
  SymbolsDoc,
  TransitionRow,
  TranslationEntry,
} from '../types'

const text = (el: Element | null | undefined, tag: string): string => {
  if (!el) return ''
  for (const child of el.children) {
    if (child.tagName === tag) return (child.textContent ?? '').trim()
  }
  return ''
}

const normalizeZh = (value: string): string => value.replaceAll('变流器', '变频器')

/** 解析 "a, b\nc" 形式的名单（StateFilter 的类别/状态列表） */
const parseNameList = (raw: string): string[] =>
  raw
    .split(/[,\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean)

/** 从浏览器 parsererror 文本中尽量提取行列号 */
const extractLineCol = (msg: string): string | null => {
  const m = msg.match(/line[\s:]*(\d+)(?:[^\d]+column[\s:]*(\d+))?/i)
  if (!m) return null
  return m[2] ? `第 ${m[1]} 行第 ${m[2]} 列` : `第 ${m[1]} 行`
}

const fail = (title: string, detail: string | undefined, suggestions: string[]): ParseResult => ({
  ok: false,
  error: { title, detail, suggestions } satisfies ParseFailure,
})

/**
 * 将 symbols.xml 文本解析为结构化文档。
 * 解析失败时给出具体原因与建议检查的位置。
 */
export function parseSymbolsXml(xmlText: string, fileName = ''): ParseResult {
  if (!xmlText || !xmlText.trim()) {
    return fail('文件内容为空', undefined, [
      '确认选择的文件是否正确',
      '文件是否在导出或拷贝过程中被截断',
    ])
  }
  // 常见误传：Excel 程序表本体（zip 开头 PK）或其他二进制
  if (xmlText.startsWith('PK')) {
    return fail(
      '这似乎是一个压缩包/Office 文件，而不是 symbols.xml',
      '文件以 "PK" 开头，通常是 .xlsx / .zip 等格式。',
      ['请上传由程序表生成的 symbols.xml 文本文件，而不是 Excel 程序表本体'],
    )
  }

  const dom = new DOMParser().parseFromString(xmlText, 'text/xml')
  const parseError = dom.querySelector('parsererror')
  if (parseError) {
    const raw = (parseError.textContent ?? '').replace(/\s+/g, ' ').trim()
    const pos = extractLineCol(raw)
    return fail(
      pos ? `XML 语法错误（${pos} 附近）` : 'XML 语法错误',
      raw,
      [
        pos ? `打开文件检查 ${pos} 附近的内容` : '用文本编辑器检查文件语法',
        '表达式中的 <、>、& 字符必须写成 &lt;、&gt;、&amp;',
        '检查是否存在未闭合或交错的标签',
        '确认文件编码为 UTF-8/ASCII，且未被其他程序改动',
      ],
    )
  }

  const root = dom.documentElement
  if (root.tagName !== 'Controller') {
    return fail(
      `根元素是 <${root.tagName}>，而不是预期的 <Controller>`,
      undefined,
      [
        '确认这是巴赫曼主控程序表导出的 symbols 文件',
        '检查文件开头第一个标签是否为 <Controller>',
      ],
    )
  }

  const warnings: string[] = []

  // ---------- States ----------
  const statesEl = Array.from(root.children).find((c) => c.tagName === 'States')
  if (!statesEl) {
    return fail('缺少 <States> 区块', undefined, [
      '检查 <Controller> 下是否包含 <States> 元素',
      '确认导出程序表时包含了 State Machine 工作表',
    ])
  }

  const transitions: TransitionRow[] = []
  let skipped = 0
  for (const s of statesEl.children) {
    if (s.tagName !== 'State') continue
    const row: TransitionRow = {
      machine: text(s, 'StateMachine'),
      state: text(s, 'StateName'),
      category: text(s, 'Category'),
      condition: text(s, 'ExitCondition'),
      next: text(s, 'NextState'),
      timeOut: text(s, 'TimeOut') || undefined,
      timeParameter: text(s, 'TimeParameter') || undefined,
      timeOutConsequence: text(s, 'TimeOutConsequence') || undefined,
      displayNameEn: text(s, 'DisplayNameen_GB') || undefined,
      descriptionEn: text(s, 'Descriptionen_GB') || undefined,
      sourceRow: text(s, 'SourceRow') || undefined,
      sourceSheet: text(s, 'SourceSheet') || undefined,
    }
    if (!row.machine || !row.state || !row.next) {
      skipped++
      continue
    }
    transitions.push(row)
  }
  if (skipped > 0) {
    warnings.push(`有 ${skipped} 行 <State> 缺少 StateMachine/StateName/NextState 字段，已跳过`)
  }
  if (transitions.length === 0) {
    return fail('<States> 区块中没有可用的状态定义', undefined, [
      '检查 <States> 下的 <State> 元素是否包含 StateName、StateMachine、NextState 子元素',
      '确认文件未被截断（结尾应有 </Controller>）',
    ])
  }

  // ---------- 汇聚为状态节点 ----------
  const states = new Map<string, StateNode[]>()
  const stateIndex = new Map<string, Map<string, StateNode>>()
  const machineOrder: string[] = []

  const getNode = (machine: string, name: string): StateNode => {
    let idx = stateIndex.get(machine)
    if (!idx) {
      idx = new Map()
      stateIndex.set(machine, idx)
      states.set(machine, [])
      machineOrder.push(machine)
    }
    let node = idx.get(name)
    if (!node) {
      node = {
        machine,
        name,
        category: '',
        outgoing: [],
        incoming: [],
        isUniversal: name === 'Universal',
      }
      idx.set(name, node)
      states.get(machine)!.push(node)
    }
    return node
  }

  for (const row of transitions) {
    const node = getNode(row.machine, row.state)
    if (!node.category && row.category) node.category = row.category
    if (!node.displayNameEn && row.displayNameEn) node.displayNameEn = row.displayNameEn
    if (!node.descriptionEn && row.descriptionEn) node.descriptionEn = row.descriptionEn
    if (!node.sourceRow && row.sourceRow) {
      node.sourceRow = row.sourceRow
      node.sourceSheet = row.sourceSheet
    }
    if (row.timeOut || row.timeParameter) {
      node.timeOut = node.timeOut ?? row.timeOut
      node.timeParameter = node.timeParameter ?? row.timeParameter
      node.timeOutConsequence = node.timeOutConsequence ?? row.timeOutConsequence
    }
    if (row.next === 'Action') {
      node.entryAction = node.entryAction ? `${node.entryAction}\n${row.condition}` : row.condition
    } else {
      node.outgoing.push(row)
      const target = getNode(row.machine, row.next)
      target.incoming.push(row)
    }
  }

  // ---------- StateFilters ----------
  const stateFilters: StateFilterDef[] = []
  const filtersEl = Array.from(root.children).find((c) => c.tagName === 'StateFilters')
  if (filtersEl) {
    for (const f of filtersEl.children) {
      if (f.tagName !== 'StateFilter') continue
      const name = text(f, 'StateFilterName')
      if (!name) continue
      stateFilters.push({
        name,
        machine: text(f, 'StateMachine'),
        includedCategories: parseNameList(text(f, 'IncludedCategories')),
        excludedCategories: parseNameList(text(f, 'ExcludedCategories')),
        includedStates: parseNameList(text(f, 'IncludedStates')),
        excludedStates: parseNameList(text(f, 'ExcludedStates')),
        sourceRow: text(f, 'SourceRow') || undefined,
      })
    }
  } else {
    warnings.push('未找到 <StateFilters> 区块，状态过滤器信息不可用')
  }

  // ---------- StateMachines（用于机器顺序） ----------
  const machineIndexMap = new Map<string, number>()
  const machinesEl = Array.from(root.children).find((c) => c.tagName === 'StateMachines')
  if (machinesEl) {
    for (const m of machinesEl.children) {
      if (m.tagName !== 'StateMachine') continue
      const name = text(m, 'Name')
      const idx = Number(text(m, 'Index'))
      if (name) machineIndexMap.set(name, Number.isFinite(idx) ? idx : 99)
    }
  }

  const machines: MachineInfo[] = machineOrder
    .map((name, i) => {
      const nodes = states.get(name)!
      const transitionCount = nodes.reduce((acc, n) => acc + n.outgoing.length, 0)
      return {
        name,
        index: machineIndexMap.get(name) ?? 50 + i,
        stateCount: nodes.length,
        transitionCount,
      }
    })
    .sort((a, b) => a.index - b.index)

  // ---------- Channels ----------
  const channels: Channel[] = []
  const channelIndex = new Map<string, Channel>()
  const channelsEl = Array.from(root.children).find((c) => c.tagName === 'Channels')
  if (channelsEl) {
    for (const c of channelsEl.children) {
      if (c.tagName !== 'Channel') continue
      const ch: Channel = {}
      for (const field of c.children) {
        const value = (field.textContent ?? '').trim()
        ch[field.tagName] = field.tagName.endsWith('zh_CN') ? normalizeZh(value) : value
      }
      if (!ch.Name) continue
      channels.push(ch)
      channelIndex.set(ch.Name, ch)
    }
  }
  if (channels.length === 0) {
    warnings.push('未解析到任何 <Channel>，报警逻辑/参数变量页将不可用')
  }

  // ---------- Translations ----------
  const translations: TranslationEntry[] = []
  const trEl = Array.from(root.children).find((c) => c.tagName === 'Translations')
  if (trEl) {
    for (const t of trEl.children) {
      if (t.tagName !== 'Translation') continue
      translations.push({
        id: text(t, 'ID'),
        en: text(t, 'Localeen_GB'),
        zh: normalizeZh(text(t, 'Localezh_CN')),
      })
    }
  }

  const doc: SymbolsDoc = {
    meta: {
      version: text(root, 'Version') || fileName || '未知版本',
      projectName: text(root, 'ProjectName'),
      projectCode: text(root, 'ProjectCode'),
      spreadsheetPath: text(root, 'SpreadsheetPath'),
      controllerIp: text(root, 'ControllerIpAddress'),
    },
    machines,
    states,
    stateIndex,
    transitions,
    stateFilters,
    channels,
    channelIndex,
    translations,
    warnings,
  }
  return { ok: true, doc }
}

/** 判断某状态是否属于某个 StateFilter */
export function filterIncludesState(filter: StateFilterDef, node: StateNode): boolean {
  if (filter.machine && filter.machine !== node.machine) return false
  const catIncluded =
    filter.includedCategories.includes('*') ||
    filter.includedCategories.includes(node.category)
  const included = catIncluded || filter.includedStates.includes(node.name)
  if (!included) return false
  if (filter.excludedCategories.includes(node.category)) return false
  if (filter.excludedStates.includes(node.name)) return false
  return true
}

/** 获取某状态所属的全部 StateFilter */
export function filtersOfState(doc: SymbolsDoc, node: StateNode): StateFilterDef[] {
  return doc.stateFilters.filter((f) => filterIncludesState(f, node))
}
