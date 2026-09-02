import { parseScadaCsvRows, parseScadaTimestamp, visitScadaCsvRows, type ScadaEncoding, type ScadaTimestamp } from './scada'
import type { DiagnosticQuality } from './types'

export type HistoryHeaderStyle = 'fastfools-two-row' | 'single-row'

export interface HistorySignal {
  index: number
  rawHeader: string
  pointName: string
  description?: string
  unit?: string
  values: Float64Array
  missingCount: number
  invalidCount: number
  minimum?: number
  maximum?: number
}

export interface HistoryInvalidCell {
  sourceRow: number
  columnIndex: number
  pointName: string
  rawValue: string
  kind: 'missing' | 'nonnumeric'
}

export interface FastFoolsHistoryFile {
  fileName: string
  relativePath: string
  byteLength: number
  encoding: ScadaEncoding
  headerStyle: HistoryHeaderStyle
  headerRows: number[]
  turbine?: string
  timestamps: ScadaTimestamp[]
  sourceRows: Uint32Array
  signals: HistorySignal[]
  startTime: ScadaTimestamp
  endTime: ScadaTimestamp
  samplePeriodMs?: number
  samplePeriodVerified: boolean
  duplicateTimestampCount: number
  reversedTimestampCount: number
  gapCount: number
  invalidCells: HistoryInvalidCell[]
  qualities: DiagnosticQuality[]
}

export type HistoryParseErrorCode =
  | 'empty-file'
  | 'unsupported-encoding'
  | 'unsupported-format'
  | 'column-mismatch'
  | 'invalid-timestamp'

export class HistoryParseError extends Error {
  readonly code: HistoryParseErrorCode
  readonly sourceRow?: number

  constructor(code: HistoryParseErrorCode, message: string, sourceRow?: number) {
    super(message)
    this.name = 'HistoryParseError'
    this.code = code
    this.sourceRow = sourceRow
  }
}

export interface FastFoolsHistoryGroup {
  name: string
  sourceRow?: number
  sourceFile?: string
}

export interface FastFoolsHistorizedPoint {
  group: string
  name: string
  sourceRow?: number
  sourceFile?: string
}

export interface FastFoolsPointDescription {
  name: string
  description: string
  sourceRow?: number
  sourceFile?: string
}

/** FastFools 将风机清单和点定义都放在 @ITEM_DF 区；必须根据记录内容再区分。 */
export interface FastFoolsTurbineDirectoryEntry {
  stationName: string
  controllerInstance: string
  turbine: string
  sourceRow?: number
  sourceFile?: string
}

export type FastFoolsQliSection = 'HIS_GROUP_DF' | 'ITEM_HIS_DF' | 'ITEM_DF' | 'ITEM_HISTORY'

/** 记录在本地缓存中的角色，不把 QLI 的区名误当作业务语义。 */
export type FastFoolsQliSourceRole =
  | 'history-groups'
  | 'historized-points'
  | 'global-point-directory'
  | 'turbine-directory'
  | 'history-values'
  | 'unknown'

export interface FastFoolsCachedHistorySeries {
  sourceFile: string
  group: string
  pointName: string
  turbine?: string
  timestamps: ScadaTimestamp[]
  sourceRows: Uint32Array
  values: Float64Array
  startTime: ScadaTimestamp
  endTime: ScadaTimestamp
  samplePeriodMs?: number
  duplicateTimestampCount: number
  reversedTimestampCount: number
  gapCount: number
  invalidValueCount: number
  minimum?: number
  maximum?: number
  qualities: DiagnosticQuality[]
}

export interface FastFoolsQliFile {
  fileName: string
  relativePath: string
  byteLength: number
  encoding: ScadaEncoding
  section: FastFoolsQliSection
  sourceRole: FastFoolsQliSourceRole
  groups: FastFoolsHistoryGroup[]
  historizedPoints: FastFoolsHistorizedPoint[]
  pointDescriptions: FastFoolsPointDescription[]
  turbines: FastFoolsTurbineDirectoryEntry[]
  historySeries: FastFoolsCachedHistorySeries[]
  qualities: DiagnosticQuality[]
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const POINT = /^(?:(?:INS\d{3})\.)?UNIT\.[A-Za-z0-9_]+$/i

function quality(
  code: DiagnosticQuality['code'],
  severity: DiagnosticQuality['severity'],
  message: string,
): DiagnosticQuality {
  return { code, severity, message }
}

export function decodeHistoryCsv(bytes: ArrayBuffer | Uint8Array): { text: string; encoding: ScadaEncoding } {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (!data.byteLength) throw new HistoryParseError('empty-file', '历史趋势 CSV 文件为空。')
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), encoding: 'UTF-8' }
  } catch {
    try {
      return { text: new TextDecoder('gb18030', { fatal: true }).decode(data), encoding: 'GB18030' }
    } catch {
      throw new HistoryParseError(
        'unsupported-encoding',
        '文件既不是有效 UTF-8，也不能按 GB18030 无损解码；已停止解析以避免损坏中文点位说明。',
      )
    }
  }
}

function blank(row: { cells: string[] }): boolean {
  return row.cells.every((cell) => cell.trim() === '')
}

function twoRowHeader(rows: ReturnType<typeof parseScadaCsvRows>): boolean {
  if (rows.length < 3 || rows[0].cells[0]?.trim() || rows[1].cells[0]?.trim()) return false
  if (rows[0].cells.length !== rows[1].cells.length || rows[0].cells.length < 2) return false
  return rows[1].cells.slice(1).every((cell) => POINT.test(cell.trim()))
}

function splitSingleHeader(raw: string): { pointName: string; description?: string } {
  const trimmed = raw.trim()
  const match = trimmed.match(/^(.+?)[（(]([^（）()]*)[）)]$/)
  const pointName = (match?.[1] ?? trimmed).trim()
  if (!POINT.test(pointName)) {
    throw new HistoryParseError(
      'unsupported-format',
      `历史趋势列“${trimmed}”没有可验证的 UNIT 点名，不能安全识别。`,
    )
  }
  return { pointName, description: match?.[2].trim() || undefined }
}

function mode(values: number[]): number | undefined {
  if (!values.length) return undefined
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0]
}

function turbineFrom(path: string, pointName: string): string | undefined {
  const named = path.match(/(?:^|[^A-Za-z0-9])((?:BZ|HG|XZ)\d{1,3})(?:[^A-Za-z0-9]|$)/i)?.[1]
  if (named) return named.toUpperCase()
  const instance = pointName.match(/^(INS\d{3})\./i)?.[1]
  return instance?.toUpperCase()
}

export function parseFastFoolsHistoryCsv(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  relativePath = fileName,
): FastFoolsHistoryFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const decoded = decodeHistoryCsv(data)
  const rows = parseScadaCsvRows(decoded.text).filter((row) => !blank(row))
  if (rows.length < 2) throw new HistoryParseError('unsupported-format', '历史趋势 CSV 没有足够的表头和数据行。')

  const isTwoRow = twoRowHeader(rows)
  const firstHeader = rows[0]
  const headerStyle: HistoryHeaderStyle = isTwoRow ? 'fastfools-two-row' : 'single-row'
  const dataStart = isTwoRow ? 2 : 1
  const expectedColumns = firstHeader.cells.length
  if (expectedColumns < 2) {
    throw new HistoryParseError('unsupported-format', '历史趋势至少需要时间列和一个信号列。', firstHeader.sourceRow)
  }
  if (!isTwoRow && !/^(?:采样时间|时间)$/i.test(firstHeader.cells[0].trim())) {
    throw new HistoryParseError(
      'unsupported-format',
      '无法识别历史趋势表头；需要 FastFools 两行表头，或以“采样时间/时间”开头的单行表头。',
      firstHeader.sourceRow,
    )
  }
  const definitions = firstHeader.cells.slice(1).map((rawHeader, offset) => {
    if (isTwoRow) {
      const pointName = rows[1].cells[offset + 1].trim()
      return {
        rawHeader,
        pointName,
        description: rawHeader.trim() || undefined,
      }
    }
    return { rawHeader, ...splitSingleHeader(rawHeader) }
  })
  if (!definitions.length) throw new HistoryParseError('unsupported-format', '历史趋势没有信号列。')

  const dataRows = rows.slice(dataStart)
  if (!dataRows.length) throw new HistoryParseError('unsupported-format', '历史趋势表没有数据行。')
  for (const row of dataRows) {
    if (row.cells.length !== expectedColumns) {
      throw new HistoryParseError(
        'column-mismatch',
        `第 ${row.sourceRow} 行有 ${row.cells.length} 列，表头为 ${expectedColumns} 列；已停止解析以避免点位错列。`,
        row.sourceRow,
      )
    }
  }

  let timestamps: ScadaTimestamp[]
  try {
    timestamps = dataRows.map((row) => parseScadaTimestamp(row.cells[0], row.sourceRow))
  } catch (reason) {
    throw new HistoryParseError(
      'invalid-timestamp',
      reason instanceof Error ? reason.message : String(reason),
      (reason as { sourceRow?: number }).sourceRow,
    )
  }
  const sourceRows = Uint32Array.from(dataRows.map((row) => row.sourceRow))
  const invalidCells: HistoryInvalidCell[] = []
  const signals = definitions.map((definition, signalOffset): HistorySignal => {
    const index = signalOffset + 1
    const values = new Float64Array(dataRows.length)
    let missingCount = 0
    let invalidCount = 0
    let minimum = Number.POSITIVE_INFINITY
    let maximum = Number.NEGATIVE_INFINITY
    for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex += 1) {
      const rawValue = dataRows[rowIndex].cells[index].trim()
      if (!rawValue) {
        values[rowIndex] = Number.NaN
        missingCount += 1
        invalidCells.push({
          sourceRow: dataRows[rowIndex].sourceRow,
          columnIndex: index,
          pointName: definition.pointName,
          rawValue,
          kind: 'missing',
        })
      } else if (!NUMBER.test(rawValue) || !Number.isFinite(Number(rawValue))) {
        values[rowIndex] = Number.NaN
        invalidCount += 1
        invalidCells.push({
          sourceRow: dataRows[rowIndex].sourceRow,
          columnIndex: index,
          pointName: definition.pointName,
          rawValue,
          kind: 'nonnumeric',
        })
      } else {
        const value = Number(rawValue)
        values[rowIndex] = value
        minimum = Math.min(minimum, value)
        maximum = Math.max(maximum, value)
      }
    }
    return {
      index,
      ...definition,
      values,
      missingCount,
      invalidCount,
      minimum: Number.isFinite(minimum) ? minimum : undefined,
      maximum: Number.isFinite(maximum) ? maximum : undefined,
    }
  })

  let duplicateTimestampCount = 0
  let reversedTimestampCount = 0
  const positiveDeltas: number[] = []
  for (let index = 1; index < timestamps.length; index += 1) {
    const delta = timestamps[index].localTimeMs - timestamps[index - 1].localTimeMs
    if (delta === 0) duplicateTimestampCount += 1
    else if (delta < 0) reversedTimestampCount += 1
    else positiveDeltas.push(delta)
  }
  const samplePeriodMs = mode(positiveDeltas)
  const gapCount = samplePeriodMs == null
    ? 0
    : positiveDeltas.filter((delta) => delta !== samplePeriodMs).length
  const qualities: DiagnosticQuality[] = [quality(
    'valid', 'info',
    `已解析 ${timestamps.length} 个时间点和 ${signals.length} 个历史信号。`,
  )]
  if (decoded.encoding === 'GB18030') qualities.push(quality(
    'encoding-fallback', 'info', '文件不是 UTF-8，已按 GB18030 无损解码。',
  ))
  const missingCount = signals.reduce((sum, signal) => sum + signal.missingCount, 0)
  const invalidCount = signals.reduce((sum, signal) => sum + signal.invalidCount, 0)
  if (missingCount) qualities.push(quality('missing-value', 'warning', `发现 ${missingCount} 个空值，已保留为缺失值。`))
  if (invalidCount) qualities.push(quality('nonnumeric-value', 'warning', `发现 ${invalidCount} 个非数值，未参与统计。`))
  if (duplicateTimestampCount) qualities.push(quality('sample-duplicate', 'warning', `发现 ${duplicateTimestampCount} 个重复时间戳。`))
  if (reversedTimestampCount) qualities.push(quality('time-reversal', 'error', `时间有 ${reversedTimestampCount} 次倒序；不会自动跨文件排序。`))
  if (gapCount) qualities.push(quality('time-gap', 'warning', `时间有 ${gapCount} 处不符合主要采样间隔。`))
  if (samplePeriodMs == null) qualities.push(quality('sampling-uncertain', 'warning', '无法从时间列验证主要采样间隔。'))

  return {
    fileName,
    relativePath,
    byteLength: data.byteLength,
    encoding: decoded.encoding,
    headerStyle,
    headerRows: isTwoRow ? [firstHeader.sourceRow, rows[1].sourceRow] : [firstHeader.sourceRow],
    turbine: turbineFrom(relativePath, signals[0].pointName),
    timestamps,
    sourceRows,
    signals,
    startTime: timestamps[0],
    endTime: timestamps.at(-1)!,
    samplePeriodMs,
    samplePeriodVerified: samplePeriodMs != null && reversedTimestampCount === 0,
    duplicateTimestampCount,
    reversedTimestampCount,
    gapCount,
    invalidCells,
    qualities,
  }
}

type QliRow = { cells: string[]; sourceRow: number }

/**
 * QLI 常包含数万条 @ITEM_HISTORY 记录。按行交给使用者处理，避免先复制整份 CSV
 * 行数组再按点位重新分组；引号、换行和行号仍由同一 RFC 4180 读取器处理。
 */
function visitQliRows(text: string, section: string, visitor: (row: QliRow) => boolean | void): void {
  const marker = `@${section.toUpperCase()}`
  let inSection = false
  let found = false
  visitScadaCsvRows(text.replace(/^\uFEFF/, ''), (row) => {
    const first = row.cells[0]?.trim() ?? ''
    if (!inSection) {
      if (first.toUpperCase() === marker) {
        inSection = true
        found = true
      }
      return
    }
    if (first.startsWith('@')) return false
    if (!blank(row)) {
      return visitor({ cells: row.cells.map((cell) => cell.trim()), sourceRow: row.sourceRow })
    }
  })
  if (!found) throw new HistoryParseError('unsupported-format', `QLI 文件没有 @${section} 数据区。`)
}

function qliRows(text: string, section: string): QliRow[] {
  const data: QliRow[] = []
  visitQliRows(text, section, (row) => {
    data.push(row)
  })
  return data
}

/** 解析 FastFools 缓存的历史分组。分组存在不等于每个点都在该分组有归档。 */
export function parseFastFoolsGroupsQli(text: string): FastFoolsHistoryGroup[] {
  return qliRows(text, 'HIS_GROUP_DF').map((row) => ({
    name: row.cells[0],
  })).filter((item) => item.name)
}

/** 解析某次下载缓存中的“分组:点名”；这是已归档点证据，不等同于全部点定义。 */
export function parseFastFoolsHistorizedPointsQli(text: string): FastFoolsHistorizedPoint[] {
  return qliRows(text, 'ITEM_HIS_DF').map((row) => {
    const cells = row.cells
    const composite = cells[0]
    const separator = composite.indexOf(':')
    if (separator < 1 || !cells[1]) throw new HistoryParseError('unsupported-format', `无法识别历史点记录“${cells.join(',')}”。`)
    return { group: composite.slice(0, separator), name: cells[1] }
  })
}

const TURBINE_DIRECTORY_STATION = /^STATIONS\.COMMUNICATION\.(INS\d{3})$/i
const TURBINE_DIRECTORY_NAME = /^(?:BZ|HG|XZ)\d{1,3}$/i

function turbineDirectoryRows(rows: Array<{ cells: string[]; sourceRow: number }>): boolean {
  return rows.length > 0 && rows.every((row) => (
    TURBINE_DIRECTORY_STATION.test(row.cells[0] ?? '') &&
    TURBINE_DIRECTORY_NAME.test(row.cells[1] ?? '')
  ))
}

/**
 * 解析 FastFools 的风机目录。它虽然使用 @ITEM_DF 区，但不是测量点、历史点或历史值。
 */
export function parseFastFoolsTurbineDirectoryQli(text: string): FastFoolsTurbineDirectoryEntry[] {
  const rows = qliRows(text, 'ITEM_DF')
  if (!turbineDirectoryRows(rows)) {
    throw new HistoryParseError('unsupported-format', '该 @ITEM_DF 文件不符合已验证的风机目录记录格式。')
  }
  return rows.map((row) => {
    const match = row.cells[0].match(TURBINE_DIRECTORY_STATION)!
    return {
      stationName: row.cells[0],
      controllerInstance: match[1].toUpperCase(),
      turbine: row.cells[1].toUpperCase(),
    }
  })
}

/** 解析可浏览点的名称与说明。它只能证明点定义存在，不能证明该点已进入历史归档。 */
export function parseFastFoolsPointDescriptionsQli(text: string): FastFoolsPointDescription[] {
  const rows = qliRows(text, 'ITEM_DF')
  if (turbineDirectoryRows(rows)) {
    throw new HistoryParseError('unsupported-format', '该 @ITEM_DF 文件是风机目录，不能作为历史测量点定义解析。')
  }
  return rows.map((row) => ({
    name: row.cells[0], description: row.cells[1] ?? '',
  }))
    .filter((item) => item.name)
}

const QLI_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/** FastFools 缓存使用日-月-年墙上时间；不把它解释为 UTC。 */
export function parseFastFoolsQliTimestamp(value: string, sourceRow?: number): ScadaTimestamp {
  const original = value.trim()
  const match = original.match(
    /^(?:(\d{1,2})[-/](\d{1,2})[-/](\d{4})|(\d{4})[-/](\d{1,2})[-/](\d{1,2}))[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,3}))?)?$/,
  )
  if (!match) throw new HistoryParseError('invalid-timestamp', `无法识别 QLI 时间“${original}”。`, sourceRow)
  const day = Number(match[1] ?? match[6])
  const month = Number(match[2] ?? match[5])
  const year = Number(match[3] ?? match[4])
  const hour = Number(match[7])
  const minute = Number(match[8])
  const second = Number(match[9] ?? 0)
  const fraction = match[10] ?? ''
  const milliseconds = Number(fraction.padEnd(3, '0'))
  const localTimeMs = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds)
  const check = new Date(localTimeMs)
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day || check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second ||
    check.getUTCMilliseconds() !== milliseconds
  ) throw new HistoryParseError('invalid-timestamp', `QLI 时间“${original}”包含无效日期或时刻。`, sourceRow)
  const precisionMs = fraction
    ? 10 ** (3 - fraction.length) as 1 | 10 | 100
    : match[9] == null ? 60_000 : 1_000
  const two = (number: number) => String(number).padStart(2, '0')
  const canonical = `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}${fraction ? `.${fraction.padEnd(3, '0')}` : ''}`
  return { original, canonical, precisionMs, localTimeMs }
}

function qliSection(text: string): FastFoolsQliSection {
  const sections: FastFoolsQliSection[] = ['HIS_GROUP_DF', 'ITEM_HIS_DF', 'ITEM_DF', 'ITEM_HISTORY']
  const found = sections.find((section) => new RegExp(`^@${section}$`, 'im').test(text))
  if (!found) throw new HistoryParseError('unsupported-format', 'QLI 文件没有可识别的 FastFools 数据区。')
  return found
}

interface CachedSeriesAccumulator {
  group: string
  pointName: string
  timestamps: ScadaTimestamp[]
  values: number[]
  sourceRows: number[]
  invalidValueCount: number
}

function cachedSeriesFromQliText(text: string, sourceFile: string): FastFoolsCachedHistorySeries[] {
  const groups = new Map<string, CachedSeriesAccumulator>()
  visitQliRows(text, 'ITEM_HISTORY', (row) => {
    const [valueRaw, timeRaw, nameRaw] = row.cells
    const slash = (nameRaw ?? '').indexOf('/')
    const composite = slash < 0 ? nameRaw : nameRaw.slice(0, slash)
    const separator = (composite ?? '').indexOf(':')
    if (separator < 1 || !composite.slice(separator + 1)) {
      throw new HistoryParseError('unsupported-format', `无法识别历史值记录“${row.cells.join(',')}”。`, row.sourceRow)
    }
    const group = composite.slice(0, separator).trim()
    const pointName = composite.slice(separator + 1).trim()
    const timestamp = parseFastFoolsQliTimestamp(timeRaw, row.sourceRow)
    const parsed = (valueRaw ?? '').trim()
    const value = QLI_NUMBER.test(parsed) ? Number(parsed) : Number.NaN
    if (parsed && !Number.isFinite(value)) {
      throw new HistoryParseError('unsupported-format', `QLI 历史值“${parsed}”不是有限数值。`, row.sourceRow)
    }
    const key = `${group}\u0000${pointName}`
    const series = groups.get(key) ?? {
      group,
      pointName,
      timestamps: [],
      values: [],
      sourceRows: [],
      invalidValueCount: 0,
    }
    series.timestamps.push(timestamp)
    series.values.push(value)
    series.sourceRows.push(row.sourceRow)
    if (!parsed) series.invalidValueCount += 1
    groups.set(key, series)
  })

  return [...groups.values()].map((series) => {
    const { group, pointName, timestamps } = series
    const values = Float64Array.from(series.values)
    const sourceRows = Uint32Array.from(series.sourceRows)
    let duplicateTimestampCount = 0
    let reversedTimestampCount = 0
    const positiveDeltas: number[] = []
    for (let index = 1; index < timestamps.length; index += 1) {
      const delta = timestamps[index].localTimeMs - timestamps[index - 1].localTimeMs
      if (delta === 0) duplicateTimestampCount += 1
      else if (delta < 0) reversedTimestampCount += 1
      else positiveDeltas.push(delta)
    }
    const samplePeriodMs = mode(positiveDeltas)
    const gapCount = samplePeriodMs == null ? 0 : positiveDeltas.filter((delta) => delta !== samplePeriodMs).length
    let minimum = Number.POSITIVE_INFINITY
    let maximum = Number.NEGATIVE_INFINITY
    for (const value of values) {
      if (!Number.isFinite(value)) continue
      minimum = Math.min(minimum, value)
      maximum = Math.max(maximum, value)
    }
    const qualities: DiagnosticQuality[] = []
    const invalidValueCount = series.invalidValueCount
    if (invalidValueCount) qualities.push(quality('nonnumeric-value', 'warning', `发现 ${invalidValueCount} 个空历史值，已保留为缺失值。`))
    if (duplicateTimestampCount) qualities.push(quality('sample-duplicate', 'warning', `发现 ${duplicateTimestampCount} 个重复历史时间戳。`))
    if (reversedTimestampCount) qualities.push(quality('time-reversal', 'error', `历史值时间有 ${reversedTimestampCount} 次倒序；不会自动重排。`))
    if (gapCount) qualities.push(quality('time-gap', 'warning', `历史值时间有 ${gapCount} 处不符合主要采样间隔。`))
    return {
      sourceFile, group, pointName, turbine: turbineFrom('', pointName), timestamps, sourceRows, values,
      startTime: timestamps[0], endTime: timestamps.at(-1)!, samplePeriodMs,
      duplicateTimestampCount, reversedTimestampCount, gapCount, invalidValueCount,
      minimum: Number.isFinite(minimum) ? minimum : undefined,
      maximum: Number.isFinite(maximum) ? maximum : undefined,
      qualities,
    }
  })
}

/** 解析 FastFools ExportHisData 的单个本地 QLI 缓存文件。 */
export function parseFastFoolsQliFile(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  relativePath = fileName,
): FastFoolsQliFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const decoded = decodeHistoryCsv(data)
  const section = qliSection(decoded.text)
  // 只有小型目录/定义区需要完整行列表；大 ITEM_HISTORY 始终逐行处理。
  const rows = section === 'ITEM_HISTORY' ? undefined : qliRows(decoded.text, section)
  const sourceRole: FastFoolsQliSourceRole = section === 'HIS_GROUP_DF'
    ? 'history-groups'
    : section === 'ITEM_HIS_DF'
      ? 'historized-points'
      : section === 'ITEM_HISTORY'
        ? 'history-values'
        : turbineDirectoryRows(rows!)
          ? 'turbine-directory'
          : 'global-point-directory'
  const qualities: DiagnosticQuality[] = [quality('valid', 'info', `已解析 FastFools ${section} 缓存。`)]
  if (decoded.encoding === 'GB18030') qualities.push(quality('encoding-fallback', 'info', '文件不是 UTF-8，已按 GB18030 无损解码。'))
  const result: FastFoolsQliFile = {
    fileName, relativePath, byteLength: data.byteLength, encoding: decoded.encoding, section, sourceRole,
    groups: [], historizedPoints: [], pointDescriptions: [], turbines: [], historySeries: [], qualities,
  }
  if (section === 'HIS_GROUP_DF') result.groups = rows!.map((row) => ({
    name: row.cells[0], sourceRow: row.sourceRow, sourceFile: relativePath,
  })).filter((item) => item.name)
  else if (section === 'ITEM_HIS_DF') result.historizedPoints = rows!.map((row) => {
    const composite = row.cells[0] ?? ''
    const separator = composite.indexOf(':')
    if (separator < 1 || !row.cells[1]) throw new HistoryParseError('unsupported-format', `无法识别历史点记录“${row.cells.join(',')}”。`, row.sourceRow)
    return { group: composite.slice(0, separator), name: row.cells[1], sourceRow: row.sourceRow, sourceFile: relativePath }
  })
  else if (section === 'ITEM_DF' && sourceRole === 'turbine-directory') result.turbines = rows!.map((row) => {
    const match = row.cells[0].match(TURBINE_DIRECTORY_STATION)!
    return {
      stationName: row.cells[0], controllerInstance: match[1].toUpperCase(), turbine: row.cells[1].toUpperCase(),
      sourceRow: row.sourceRow, sourceFile: relativePath,
    }
  })
  else if (section === 'ITEM_DF') result.pointDescriptions = rows!.map((row) => ({
    name: row.cells[0], description: row.cells[1] ?? '', sourceRow: row.sourceRow, sourceFile: relativePath,
  })).filter((item) => item.name)
  else result.historySeries = cachedSeriesFromQliText(decoded.text, relativePath)
  return result
}

export interface FastFoolsHistoryCacheIndex {
  files: FastFoolsQliFile[]
  groups: FastFoolsHistoryGroup[]
  historizedPoints: FastFoolsHistorizedPoint[]
  pointDescriptions: FastFoolsPointDescription[]
  turbines: FastFoolsTurbineDirectoryEntry[]
  historySeries: FastFoolsCachedHistorySeries[]
}

/**
 * 对同一逻辑点名的本机证据按强度分级。它描述的是导入文件实际证明了什么，
 * 不表示当前 FastFools 服务、风机或账号仍具备相同导出权限。
 */
export type FastFoolsPointAvailability =
  | 'actual-export'
  | 'cached-values'
  | 'historized-point'
  | 'definition-only'

export interface FastFoolsPointDefinitionEvidence {
  relativePath: string
  sourceRow?: number
}

export interface FastFoolsPointHistoricalListingEvidence {
  relativePath: string
  sourceRow?: number
  group: string
}

export interface FastFoolsPointCachedValueEvidence {
  relativePath: string
  group: string
  valueCount: number
  startTime: ScadaTimestamp
  endTime: ScadaTimestamp
  samplePeriodMs?: number
}

export interface FastFoolsPointExportEvidence {
  relativePath: string
  turbine?: string
  sourceColumn: number
  valueCount: number
  startTime: ScadaTimestamp
  endTime: ScadaTimestamp
  samplePeriodMs?: number
  samplePeriodVerified: boolean
}

export interface FastFoolsPointAvailabilityEntry {
  /** 移除 INS### 实例前缀后的逻辑点名，便于并列比对不同风机的同名点。 */
  pointName: string
  availability: FastFoolsPointAvailability
  descriptions: string[]
  groups: string[]
  controllerInstances: string[]
  turbines: string[]
  definitions: FastFoolsPointDefinitionEvidence[]
  historicalListings: FastFoolsPointHistoricalListingEvidence[]
  cachedValues: FastFoolsPointCachedValueEvidence[]
  exports: FastFoolsPointExportEvidence[]
}

export interface FastFoolsPointAvailabilityCatalog {
  entries: FastFoolsPointAvailabilityEntry[]
}

function catalogPointName(pointName: string): string {
  return pointName.trim().replace(/^INS\d{3}\./i, '')
}

function catalogControllerInstance(pointName: string): string | undefined {
  return pointName.trim().match(/^(INS\d{3})\./i)?.[1]?.toUpperCase()
}

function appendUnique(values: string[], value: string | undefined): void {
  if (value && !values.includes(value)) values.push(value)
}

function availabilityOf(entry: Pick<FastFoolsPointAvailabilityEntry, 'exports' | 'cachedValues' | 'historicalListings'>): FastFoolsPointAvailability {
  if (entry.exports.length) return 'actual-export'
  if (entry.cachedValues.length) return 'cached-values'
  if (entry.historicalListings.length) return 'historized-point'
  return 'definition-only'
}

/**
 * 合并已导出的 CSV 与 QLI 本地缓存，不把“全局点定义”升级为“可导出”。
 * 只有实际导入的 CSV 才能证明该点曾被导出；ITEM_HISTORY 只证明缓存曾有返回值。
 */
export function buildFastFoolsPointAvailabilityCatalog(
  historyFiles: FastFoolsHistoryFile[],
  qliFiles: FastFoolsQliFile[],
): FastFoolsPointAvailabilityCatalog {
  const entries = new Map<string, FastFoolsPointAvailabilityEntry>()
  const entryFor = (rawName: string): FastFoolsPointAvailabilityEntry => {
    const pointName = catalogPointName(rawName)
    const key = pointName.toUpperCase()
    const existing = entries.get(key)
    if (existing) return existing
    const created: FastFoolsPointAvailabilityEntry = {
      pointName,
      availability: 'definition-only',
      descriptions: [],
      groups: [],
      controllerInstances: [],
      turbines: [],
      definitions: [],
      historicalListings: [],
      cachedValues: [],
      exports: [],
    }
    entries.set(key, created)
    return created
  }
  const rememberPointIdentity = (entry: FastFoolsPointAvailabilityEntry, rawName: string): void => {
    appendUnique(entry.controllerInstances, catalogControllerInstance(rawName))
  }

  for (const file of qliFiles) {
    for (const point of file.pointDescriptions) {
      const entry = entryFor(point.name)
      rememberPointIdentity(entry, point.name)
      appendUnique(entry.descriptions, point.description || undefined)
      entry.definitions.push({ relativePath: point.sourceFile ?? file.relativePath, sourceRow: point.sourceRow })
    }
    for (const point of file.historizedPoints) {
      const entry = entryFor(point.name)
      rememberPointIdentity(entry, point.name)
      appendUnique(entry.groups, point.group)
      entry.historicalListings.push({
        relativePath: point.sourceFile ?? file.relativePath,
        sourceRow: point.sourceRow,
        group: point.group,
      })
    }
    for (const series of file.historySeries) {
      const entry = entryFor(series.pointName)
      rememberPointIdentity(entry, series.pointName)
      appendUnique(entry.groups, series.group)
      entry.cachedValues.push({
        relativePath: series.sourceFile,
        group: series.group,
        valueCount: series.values.length,
        startTime: series.startTime,
        endTime: series.endTime,
        samplePeriodMs: series.samplePeriodMs,
      })
    }
  }

  const turbinesByController = new Map<string, string[]>()
  for (const file of qliFiles) {
    for (const mapping of file.turbines) {
      const turbines = turbinesByController.get(mapping.controllerInstance) ?? []
      appendUnique(turbines, mapping.turbine)
      turbinesByController.set(mapping.controllerInstance, turbines)
    }
  }
  for (const file of historyFiles) {
    for (const signal of file.signals) {
      const entry = entryFor(signal.pointName)
      rememberPointIdentity(entry, signal.pointName)
      if (file.turbine && TURBINE_DIRECTORY_NAME.test(file.turbine)) appendUnique(entry.turbines, file.turbine)
      entry.exports.push({
        relativePath: file.relativePath,
        turbine: TURBINE_DIRECTORY_NAME.test(file.turbine ?? '') ? file.turbine : undefined,
        sourceColumn: signal.index,
        valueCount: file.timestamps.length,
        startTime: file.startTime,
        endTime: file.endTime,
        samplePeriodMs: file.samplePeriodMs,
        samplePeriodVerified: file.samplePeriodVerified,
      })
    }
  }
  for (const entry of entries.values()) {
    for (const controllerInstance of entry.controllerInstances) {
      for (const turbine of turbinesByController.get(controllerInstance) ?? []) appendUnique(entry.turbines, turbine)
    }
    entry.availability = availabilityOf(entry)
    entry.descriptions.sort((left, right) => left.localeCompare(right, 'zh-CN'))
    entry.groups.sort((left, right) => left.localeCompare(right))
    entry.controllerInstances.sort()
    entry.turbines.sort()
  }
  const rank: Record<FastFoolsPointAvailability, number> = {
    'actual-export': 0,
    'cached-values': 1,
    'historized-point': 2,
    'definition-only': 3,
  }
  return {
    entries: [...entries.values()].sort((left, right) =>
      rank[left.availability] - rank[right.availability] || left.pointName.localeCompare(right.pointName),
    ),
  }
}

/** 合并多个 QLI 文件，同时对重复缓存记录去重；保留每个文件的来源。 */
export function mergeFastFoolsQliFiles(files: FastFoolsQliFile[]): FastFoolsHistoryCacheIndex {
  const unique = <T>(items: T[], key: (item: T) => string): T[] => {
    const seen = new Set<string>()
    return items.filter((item) => {
      const value = key(item)
      if (seen.has(value)) return false
      seen.add(value)
      return true
    })
  }
  const groups = unique(files.flatMap((file) => file.groups), (item) => item.name)
  const historizedPoints = unique(files.flatMap((file) => file.historizedPoints), (item) => `${item.group}\u0000${item.name}`)
  const pointDescriptions = unique(files.flatMap((file) => file.pointDescriptions), (item) => item.name)
  const turbines = unique(files.flatMap((file) => file.turbines), (item) => `${item.stationName}\u0000${item.turbine}`)
  const historySeries = unique(files.flatMap((file) => file.historySeries), (item) => `${item.group}\u0000${item.pointName}`)
  return { files, groups, historizedPoints, pointDescriptions, turbines, historySeries }
}
