import type {
  Channel,
  MachineInfo,
  ParseFailure,
  ParseResult,
  StateFilterDef,
  StateNode,
  SymbolsDoc,
  SymbolTable,
  SymbolTableRow,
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
        '确认这是主控程序表导出的 symbols 文件（巴赫曼或倍福）',
        '检查文件开头第一个标签是否为 <Controller>',
      ],
    )
  }

  const warnings: string[] = []

  // 品牌检测：倍福(TwinCAT)导出带 AMS/任务信息，状态机为嵌套结构
  const isBeckhoff = Boolean(text(root, 'TwinCATTaskName') || text(root, 'ControllerAmsId'))

  // ---------- States ----------
  // 倍福：状态、转换与过滤器嵌套在 <StateMachines> 中；巴赫曼：平铺在 <States>/<StateFilters> 中
  const machinesEl = Array.from(root.children).find((c) => c.tagName === 'StateMachines')
  const beckhoffNested =
    isBeckhoff &&
    Boolean(
      machinesEl &&
        Array.from(machinesEl.children).some(
          (m) =>
            m.tagName === 'StateMachine' &&
            Array.from(m.children).some((x) => x.tagName === 'Category'),
        ),
    )

  const transitions: TransitionRow[] = []
  const beckhoffFilters: StateFilterDef[] = []
  if (beckhoffNested) {
    parseBeckhoffStateMachines(machinesEl!, transitions, beckhoffFilters)
  } else {
  const statesEl = Array.from(root.children).find((c) => c.tagName === 'States')
  if (!statesEl) {
    return fail('缺少 <States> 区块', undefined, [
      '检查 <Controller> 下是否包含 <States> 元素',
      '确认导出程序表时包含了 State Machine 工作表',
    ])
  }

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
  if (beckhoffNested) {
    stateFilters.push(...beckhoffFilters)
  } else if (filtersEl) {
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

  // ---------- Tables（倍福滤波/调度表；巴赫曼文件无此区块） ----------
  const tables: SymbolTable[] = []
  const tablesEl = Array.from(root.children).find((c) => c.tagName === 'Tables')
  if (tablesEl) {
    for (const t of tablesEl.children) {
      if (t.tagName !== 'Table') continue
      const name = text(t, 'Name')
      if (!name) continue
      const rows: SymbolTableRow[] = []
      for (const r of t.children) {
        if (r.tagName !== 'Row') continue
        const values: Array<{ name: string; value: string }> = []
        for (const v of r.children) {
          if (v.tagName !== 'Value') continue
          values.push({ name: v.getAttribute('Name') ?? '', value: (v.textContent ?? '').trim() })
        }
        rows.push({
          name: text(r, 'RowName'),
          sourceRow: text(r, 'SourceRow') || undefined,
          sourceSheet: text(r, 'SourceSheet') || undefined,
          values,
        })
      }
      tables.push({ name, description: text(t, 'Descriptionen_GB'), rows })
    }
  }

  const doc: SymbolsDoc = {
    meta: {
      version: text(root, 'Version') || fileName || '未知版本',
      projectName: text(root, 'ProjectName'),
      projectCode: text(root, 'ProjectCode'),
      spreadsheetPath: text(root, 'SpreadsheetPath'),
      controllerIp: text(root, 'ControllerIpAddress'),
      brand: isBeckhoff ? 'beckhoff' : 'bachmann',
      beckhoff: isBeckhoff
        ? {
            amsId: text(root, 'ControllerAmsId'),
            taskName: text(root, 'TwinCATTaskName'),
            taskCycleTime: text(root, 'TwinCATTaskCycleTime'),
            hmiAmsId: text(root, 'HmiAmsId'),
            protocol: text(root, 'ControllerProtocol'),
            algorithmVersion: text(root, 'AlgorithmVersion'),
            turbineTypeCode: text(root, 'TurbineTypeCode'),
            testCode: text(root, 'TestCode'),
            customizedParaVersion: text(root, 'CustomizedParaVersion'),
          }
        : undefined,
    },
    machines,
    states,
    stateIndex,
    transitions,
    stateFilters,
    channels,
    channelIndex,
    translations,
    tables,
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

/**
 * 倍福(TwinCAT)导出的嵌套状态机结构：
 * StateMachines > StateMachine > (StateFilter | UniversalTransitions | Category > State > ExitCondition)
 * 解析为与巴赫曼平铺 <States> 相同的转换行；State/Category/NextState 名称去掉状态机前缀，
 * 使状态图、侧栏与过滤器沿用同一套逻辑。
 */
function parseBeckhoffStateMachines(
  machinesEl: Element,
  transitions: TransitionRow[],
  filters: StateFilterDef[],
): void {
  for (const m of machinesEl.children) {
    if (m.tagName !== 'StateMachine') continue
    const machine = text(m, 'Name')
    if (!machine) continue
    const strip = (name: string): string =>
      name.startsWith(machine) && name.length > machine.length ? name.slice(machine.length) : name
    const childEl = (parent: Element, tag: string): Element | undefined =>
      Array.from(parent.children).find((c) => c.tagName === tag)
    const listOf = (parent: Element | undefined, tag: string): string[] =>
      parent
        ? Array.from(parent.children)
            .filter((c) => c.tagName === tag)
            .map((c) => (c.textContent ?? '').trim())
            .filter(Boolean)
        : []

    const pushExit = (owner: string, category: string, exit: Element): void => {
      const next = strip(text(exit, 'NextState'))
      if (!next) return
      transitions.push({
        machine,
        state: owner,
        category,
        condition: text(exit, 'Expression'),
        next,
        stateFilter: text(exit, 'StateFilter') || undefined,
        descriptionEn: text(exit, 'Descriptionen_GB') || text(exit, 'Description') || undefined,
        sourceRow: text(exit, 'SourceRow') || undefined,
        sourceSheet: text(exit, 'SourceSheet') || undefined,
      })
    }

    for (const el of m.children) {
      if (el.tagName === 'StateFilter') {
        const name = text(el, 'Name')
        if (!name) continue
        filters.push({
          name,
          machine,
          includedCategories: listOf(childEl(el, 'IncludedCategories'), 'Category').map(strip),
          excludedCategories: listOf(childEl(el, 'ExcludedCategories'), 'Category').map(strip),
          includedStates: listOf(childEl(el, 'IncludedStates'), 'State').map(strip),
          excludedStates: listOf(childEl(el, 'ExcludedStates'), 'State').map(strip),
        })
      } else if (el.tagName === 'UniversalTransitions') {
        for (const exit of el.children) {
          if (exit.tagName === 'ExitCondition') pushExit('Universal', '', exit)
        }
      } else if (el.tagName === 'Category') {
        const category = strip(text(el, 'Name'))
        for (const st of el.children) {
          if (st.tagName !== 'State') continue
          const stateName = strip(text(st, 'Name'))
          if (!stateName) continue
          // 定义行：携带描述/超时/入口动作（Action 可为空，仅作为聚合元数据）
          transitions.push({
            machine,
            state: stateName,
            category,
            condition: text(st, 'Action'),
            next: 'Action',
            timeOut: text(st, 'TimeOut') || undefined,
            timeOutConsequence: text(st, 'TimeOutConsequence') || undefined,
            displayNameEn: text(st, 'DisplayNameen_GB') || undefined,
            descriptionEn: text(st, 'Descriptionen_GB') || undefined,
            sourceRow: text(st, 'SourceRow') || undefined,
            sourceSheet: text(st, 'SourceSheet') || undefined,
          })
          for (const exit of st.children) {
            if (exit.tagName === 'ExitCondition') pushExit(stateName, category, exit)
          }
        }
      }
    }
  }
}
