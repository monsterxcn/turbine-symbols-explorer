import type { DiagnosticSource } from './types'

export interface CaseGroupingHints {
  /** 解析器能从文件内容确认的风机号；键必须是来源 relativePath。 */
  turbines?: Record<string, string | undefined>
  /** 可用于区分不同故障批次的来源锚点时间；不用于证明因果。 */
  anchorTimesMs?: Record<string, number | undefined>
  /**
   * 已由解析器实际使用的辅助资料。键是诊断证据来源 ID，值是可随该案例
   * 显示的辅助来源 ID。辅助资料不能自行形成案例，也不能仅凭名称关联。
   */
  supportingSourceIdsBySourceId?: Record<string, string[] | undefined>
}

export interface DiagnosticCaseGroup {
  id: string
  label: string
  /** 用于确定案例身份、时间线和诊断结论的原始证据。 */
  sourceIds: string[]
  relativePaths: string[]
  /** 由已解析证据严格引用的定义等辅助资料，不单独形成诊断案例。 */
  supportingSourceIds: string[]
  supportingRelativePaths: string[]
  turbine?: string
  /** 组内可靠文件级锚点的有界范围；未计入相对 Pitch 行时间。 */
  anchorStartMs?: number
  anchorEndMs?: number
  basis: 'turbine' | 'directory' | 'time-window' | 'unassigned'
  confidence: 'high' | 'medium' | 'low'
}

interface SourceMeta {
  source: DiagnosticSource
  path: string
  turbine?: string
  directory?: string
  anchorTimeMs?: number
}

const CASE_WINDOW_MS = 5 * 60_000
const SUPPORTING_SOURCE_KINDS = new Set<DiagnosticSource['kind']>([
  'observer-device-definition',
  'bachmann-symbols',
])

function normalizePath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '')
}

function normalizeTurbine(value: string | undefined): string | undefined {
  const normalized = value?.trim().toUpperCase()
  return normalized || undefined
}

function parentDirectory(path: string): string | undefined {
  const separator = path.lastIndexOf('/')
  return separator > 0 ? path.slice(0, separator) : undefined
}

function caseDirectory(path: string): string | undefined {
  const parent = parentDirectory(path)
  if (!parent) return undefined
  const segments = parent.split('/').filter(Boolean)
  // Exported Bachmann folders carry a timestamp and/or the turbine instance (HG03).
  // Generic collection folders are intentionally ignored so unrelated cases are not merged.
  const index = segments.findIndex((segment) =>
    /\b\d{4}-\d{2}-\d{2}\b/.test(segment) || /\bHG\d{2,}\b/i.test(segment) ||
    /^case(?:[-_ ]|$)/i.test(segment) || /^fault(?:[-_ ]|$)/i.test(segment) || /故障/.test(segment),
  )
  if (index >= 0) return segments.slice(0, index + 1).join('/')
  if (segments.length === 1 && !/^(?:data|files|故障数据|检修资料|网侧|机侧|afe|inu)$/i.test(segments[0])) return segments[0]
  return undefined
}

function hash(value: string): string {
  let result = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index)
    result = Math.imul(result, 16777619)
  }
  return (result >>> 0).toString(16).padStart(8, '0')
}

/**
 * 将导入来源划分为可单独审阅的案例。只有解析器明确给出的风机号、案例目录或
 * 接近的故障锚点才会合并；无法证明归属的来源留在低置信度的“未分组来源”中。
 */
export function groupDiagnosticSources(
  sources: DiagnosticSource[],
  hints: CaseGroupingHints = {},
): DiagnosticCaseGroup[] {
  const sourceById = new Map(sources.map((source) => [source.id, source]))
  // Definitions have no occurrence time or measurements of their own. They can be
  // attached below only after a decoder reports that this exact file was applied.
  const metas: SourceMeta[] = sources
    .filter((source) => !SUPPORTING_SOURCE_KINDS.has(source.kind))
    .map((source) => {
    const path = normalizePath(source.relativePath || source.name)
    return {
      source,
      path,
      turbine: normalizeTurbine(hints.turbines?.[source.relativePath] ?? source.turbine),
      directory: caseDirectory(path),
        anchorTimeMs: hints.anchorTimesMs?.[source.relativePath],
      }
    })
  const parent = metas.map((_, index) => index)
  const anchorMinimum = metas.map((meta) => meta.anchorTimeMs)
  const anchorMaximum = metas.map((meta) => meta.anchorTimeMs)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    while (parent[index] !== index) {
      const next = parent[index]
      parent[index] = root
      index = next
    }
    return root
  }
  const merge = (left: number, right: number) => {
    const a = find(left)
    const b = find(right)
    if (a === b) return
    parent[b] = a
    const minimums = [anchorMinimum[a], anchorMinimum[b]].filter((value): value is number => value != null)
    const maximums = [anchorMaximum[a], anchorMaximum[b]].filter((value): value is number => value != null)
    anchorMinimum[a] = minimums.length ? Math.min(...minimums) : undefined
    anchorMaximum[a] = maximums.length ? Math.max(...maximums) : undefined
  }
  const mergeWithinAnchorWindow = (left: number, right: number): boolean => {
    const a = find(left)
    const b = find(right)
    const minimums = [anchorMinimum[a], anchorMinimum[b]].filter((value): value is number => value != null)
    const maximums = [anchorMaximum[a], anchorMaximum[b]].filter((value): value is number => value != null)
    if (!minimums.length || Math.max(...maximums) - Math.min(...minimums) > CASE_WINDOW_MS) return false
    merge(a, b)
    return true
  }

  const identitiesCompatible = (left: SourceMeta, right: SourceMeta): boolean =>
    !(left.turbine && right.turbine && left.turbine !== right.turbine)

  const anchoredCanShareCase = (left: SourceMeta, right: SourceMeta): boolean => {
    if (!identitiesCompatible(left, right)) return false
    if (left.directory && right.directory) return left.directory === right.directory
    if (left.turbine && right.turbine && left.turbine === right.turbine) return true
    // A source with no directory identity may use its parsed timestamp to join a
    // named source, but two explicitly different directories remain isolated.
    return true
  }

  // Reliable timestamps are the strongest case boundary. Sorting prevents a
  // 0/4/8-minute chain from depending on import order; the component-wide guard
  // ensures every resulting case remains within one five-minute window.
  const anchored = metas
    .map((meta, index) => ({ meta, index }))
    .filter((item): item is { meta: SourceMeta & { anchorTimeMs: number }; index: number } => item.meta.anchorTimeMs != null)
    .sort((left, right) => left.meta.anchorTimeMs - right.meta.anchorTimeMs || left.index - right.index)
  for (let left = 0; left < anchored.length; left += 1) {
    for (let right = left + 1; right < anchored.length; right += 1) {
      if (anchored[right].meta.anchorTimeMs - anchored[left].meta.anchorTimeMs > CASE_WINDOW_MS) break
      if (anchoredCanShareCase(anchored[left].meta, anchored[right].meta)) {
        mergeWithinAnchorWindow(anchored[left].index, anchored[right].index)
      }
    }
  }

  const directoryMembers = new Map<string, number[]>()
  for (const [index, meta] of metas.entries()) {
    if (meta.directory) directoryMembers.set(meta.directory, [...(directoryMembers.get(meta.directory) ?? []), index])
  }
  const ambiguousDirectories = new Set<string>()
  const multiWindowDirectories = new Set<string>()
  const forcedUnassigned = new Set(metas
    .map((meta, index) => meta.source.analysisStatus === 'failed' && meta.anchorTimeMs == null ? index : -1)
    .filter((index) => index >= 0))
  for (const members of directoryMembers.values()) {
    const turbines = new Set(members.map((index) => metas[index].turbine).filter(Boolean))
    // A directory containing explicitly different turbines is ambiguous. Same-turbine
    // files may already be joined above; unlabelled files must not choose either turbine.
    if (turbines.size > 1) {
      const directory = metas[members[0]].directory
      if (directory) ambiguousDirectories.add(directory)
      continue
    }
    const anchoredRoots = new Set(members
      .filter((index) => metas[index].anchorTimeMs != null)
      .map(find))
    const untimedMembers = members.filter((index) => metas[index].anchorTimeMs == null)
    if (anchoredRoots.size > 1) {
      const directory = metas[members[0]].directory
      if (directory) multiWindowDirectories.add(directory)
      for (const index of untimedMembers) forcedUnassigned.add(index)
      // Keep ambiguous untimed material in one low-confidence review basket.
      // It remains completely separate from every anchored occurrence and therefore
      // cannot bridge or influence any diagnosis.
      for (const index of untimedMembers.slice(1)) merge(untimedMembers[0], index)
      continue
    }
    if (anchoredRoots.size === 1) {
      const anchoredRoot = [...anchoredRoots][0]
      const representative = metas[members.find((index) => find(index) === anchoredRoot)!]
      for (const index of untimedMembers) {
        if (!forcedUnassigned.has(index) && identitiesCompatible(representative, metas[index])) merge(anchoredRoot, index)
      }
      continue
    }
    // With no time evidence, a unique non-conflicting case directory is the only
    // conservative grouping clue available.
    for (let left = 0; left < members.length; left += 1) {
      for (let right = left + 1; right < members.length; right += 1) {
        if (!forcedUnassigned.has(members[left]) && !forcedUnassigned.has(members[right]) &&
          identitiesCompatible(metas[members[left]], metas[members[right]])) {
          merge(members[left], members[right])
        }
      }
    }
  }

  // Preserve the old convenience for a batch of untimed files that names one
  // turbine but carries no case directory. A turbine alone never attaches an
  // untimed file to a timed occurrence.
  const untimedByTurbine = new Map<string, number[]>()
  for (const [index, meta] of metas.entries()) {
    if (!meta.turbine || meta.directory || meta.anchorTimeMs != null || forcedUnassigned.has(index)) continue
    untimedByTurbine.set(meta.turbine, [...(untimedByTurbine.get(meta.turbine) ?? []), index])
  }
  for (const members of untimedByTurbine.values()) {
    for (const index of members.slice(1)) merge(members[0], index)
  }

  // Sources that still have no defensible occurrence belong to one review-only
  // basket. This prevents dozens of indistinguishable “unassigned” selectors while
  // keeping the basket isolated from every timed diagnostic case.
  const unassignedMembers = metas
    .map((meta, index) => ({ meta, index }))
    .filter(({ meta, index }) => forcedUnassigned.has(index) ||
      (!meta.turbine && !meta.directory && meta.anchorTimeMs == null))
    .map(({ index }) => index)
  for (const index of unassignedMembers.slice(1)) merge(unassignedMembers[0], index)

  const buckets = new Map<number, SourceMeta[]>()
  for (const [index, meta] of metas.entries()) {
    const root = find(index)
    buckets.set(root, [...(buckets.get(root) ?? []), meta])
  }
  return [...buckets.values()]
    .map((bucket): DiagnosticCaseGroup => {
      const paths = bucket.map((meta) => meta.path).sort()
      const supportingSourceIds = [...new Set(bucket.flatMap((meta) =>
        hints.supportingSourceIdsBySourceId?.[meta.source.id] ?? [],
      ))].filter((id) => {
        const source = sourceById.get(id)
        return Boolean(source && SUPPORTING_SOURCE_KINDS.has(source.kind))
      })
      const supportingRelativePaths = supportingSourceIds
        .map((id) => sourceById.get(id))
        .filter((source): source is DiagnosticSource => Boolean(source))
        .map((source) => normalizePath(source.relativePath || source.name))
        .sort()
      const turbines = [...new Set(bucket.map((meta) => meta.turbine).filter((value): value is string => Boolean(value)))]
      const directories = [...new Set(bucket.map((meta) => meta.directory)
        .filter((value): value is string => Boolean(value))
        .filter((value) => !ambiguousDirectories.has(value)))]
      const times = bucket.map((meta) => meta.anchorTimeMs).filter((value): value is number => value != null)
      const unassignedByTimeAmbiguity = !times.length && bucket.some((meta) =>
        forcedUnassigned.has(metas.indexOf(meta)) || Boolean(meta.directory && multiWindowDirectories.has(meta.directory)),
      )
      const basis: DiagnosticCaseGroup['basis'] = unassignedByTimeAmbiguity
        ? 'unassigned'
        : turbines.length
        ? 'turbine'
        : times.length
            ? 'time-window'
          : directories.length
            ? 'directory'
            : 'unassigned'
      const confidence: DiagnosticCaseGroup['confidence'] = basis === 'unassigned'
        ? 'low'
        : basis === 'time-window'
          ? 'medium'
          : 'high'
      const anchorStartMs = times.length ? Math.min(...times) : undefined
      const anchorEndMs = times.length ? Math.max(...times) : undefined
      const timeLabel = times.length
        ? new Date(anchorStartMs!).toISOString().slice(0, 16).replace('T', ' ')
        : undefined
      const directoryLabel = directories.length === 1
        ? directories[0].split('/').at(-1) || directories[0]
        : undefined
      const label = basis === 'unassigned'
        ? '未分组来源'
        : turbines.length === 1
        ? `风机 ${turbines[0]}${timeLabel ? ` · ${timeLabel}` : directoryLabel ? ` · ${directoryLabel}` : ''}`
        : directories.length === 1
          ? directoryLabel!
          : basis === 'time-window' && times.length
            ? `故障时段 ${timeLabel}`
            : '未分组来源'
      return {
        id: `case-${hash(paths.join('\u0000'))}`,
        label,
        sourceIds: bucket.map((meta) => meta.source.id),
        relativePaths: paths,
        supportingSourceIds,
        supportingRelativePaths,
        turbine: turbines.length === 1 ? turbines[0] : undefined,
        anchorStartMs,
        anchorEndMs,
        basis,
        confidence,
      }
    })
    .sort((left, right) => {
      if (left.anchorStartMs != null || right.anchorStartMs != null) {
        if (left.anchorStartMs == null) return 1
        if (right.anchorStartMs == null) return -1
        if (left.anchorStartMs !== right.anchorStartMs) return left.anchorStartMs - right.anchorStartMs
      }
      return left.label.localeCompare(right.label) || left.id.localeCompare(right.id)
    })
}

export function sourceBelongsToCase(source: DiagnosticSource, group: DiagnosticCaseGroup): boolean {
  return group.sourceIds.includes(source.id) || group.supportingSourceIds.includes(source.id) ||
    group.relativePaths.includes(normalizePath(source.relativePath || source.name)) ||
    group.supportingRelativePaths.includes(normalizePath(source.relativePath || source.name))
}

export function pathBelongsToCase(path: string, group: DiagnosticCaseGroup): boolean {
  const normalized = normalizePath(path)
  return group.relativePaths.includes(normalized) || group.supportingRelativePaths.includes(normalized)
}

/**
 * Returns the imported source IDs that belong exclusively to one case.  A matching
 * Observer .dev may be a verified auxiliary definition for more than one recording
 * case, so clearing one case must not discard that definition from the others.
 */
export function sourceIdsToClearCase(
  activeCase: DiagnosticCaseGroup,
  allCases: DiagnosticCaseGroup[],
): Set<string> {
  const removable = new Set(activeCase.sourceIds)
  for (const sourceId of activeCase.supportingSourceIds) {
    const stillUsed = allCases.some((group) => group.id !== activeCase.id &&
      group.supportingSourceIds.includes(sourceId))
    if (!stillUsed) removable.add(sourceId)
  }
  return removable
}
