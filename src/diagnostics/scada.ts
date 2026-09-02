import type { DiagnosticQuality } from './types'

export type ScadaEncoding = 'UTF-8' | 'GB18030'

export interface ScadaTimestamp {
  /** 文件中的原始字符串；不得用补出的秒覆盖。 */
  original: string
  /** 无时区的本地墙上时间，仅用于同一风场来源内排序。 */
  canonical: string
  /** 原文件能证明的时间精度：新版为 1 秒，旧版通常只有 1 分钟。 */
  precisionMs: 1 | 10 | 100 | 1_000 | 60_000
  localTimeMs: number
}

export interface ScadaMetadata {
  reportName?: string
  turbine?: string
  faultTime?: ScadaTimestamp
  reportNameRow?: number
  turbineRow?: number
  faultTimeRow?: number
  extra: Array<{ key: string; value: string; sourceRow: number }>
}

export interface ScadaTrendColumn {
  /** CSV 中的原始列号，从 0 开始；0 始终是采样时间。 */
  index: number
  rawName: string
  name: string
  unit?: string
  values: Float64Array
  missingCount: number
  invalidCount: number
  minimum?: number
  maximum?: number
}

export interface ScadaInvalidCell {
  sourceRow: number
  columnIndex: number
  columnName: string
  rawValue: string
  kind: 'missing' | 'nonnumeric'
}

export interface ScadaTrend {
  headerRow: number
  timeHeader: string
  timestamps: ScadaTimestamp[]
  sourceRows: Uint32Array
  columns: ScadaTrendColumn[]
  samplePeriodMs?: number
  /** 只有时间戳本身达到采样精度时才为 true。 */
  samplePeriodVerified: boolean
  startTime?: ScadaTimestamp
  endTime?: ScadaTimestamp
  invalidCells: ScadaInvalidCell[]
  duplicateTimestampCount: number
  reversedTimestampCount: number
  gapCount: number
}

export interface ScadaAlarmEvent {
  time: ScadaTimestamp
  turbine: string
  name: string
  brakeLevel: string
  itemName: string
  sourceRow: number
}

export interface ScadaEventSection {
  headerRow: number
  events: ScadaAlarmEvent[]
}

export interface ScadaFaultMarker {
  time: ScadaTimestamp
  source: 'metadata' | 'file-name-clue'
  sampleIndex?: number
  exactSample: boolean
}

export interface ScadaBeforeFaultFile {
  fileName: string
  relativePath: string
  byteLength: number
  encoding: ScadaEncoding
  metadata: ScadaMetadata
  fileNameFaultTime?: ScadaTimestamp
  faultMarker?: ScadaFaultMarker
  turbine?: string
  trend: ScadaTrend
  eventSection?: ScadaEventSection
  qualities: DiagnosticQuality[]
}

export type ScadaParseErrorCode =
  | 'empty-file'
  | 'unsupported-encoding'
  | 'malformed-csv'
  | 'unsupported-format'
  | 'column-mismatch'
  | 'invalid-timestamp'

export class ScadaParseError extends Error {
  readonly code: ScadaParseErrorCode
  readonly sourceRow?: number
  readonly sourceColumn?: number

  constructor(
    code: ScadaParseErrorCode,
    message: string,
    sourceRow?: number,
    sourceColumn?: number,
  ) {
    super(message)
    this.name = 'ScadaParseError'
    this.code = code
    this.sourceRow = sourceRow
    this.sourceColumn = sourceColumn
  }
}

export interface CsvRow {
  cells: string[]
  sourceRow: number
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * RFC 4180 风格逐行读取。大型历史缓存可消费每一行而无需在内存中保留整份 CSV 行数组。
 * visitor 返回 false 时在当前完整行后停止读取。
 */
export function visitScadaCsvRows(text: string, visitor: (row: CsvRow) => boolean | void): void {
  let cells: string[] = []
  let field = ''
  let line = 1
  let rowStart = 1
  let quoted = false
  let afterQuote = false
  let fieldStarted = false

  const pushField = () => {
    cells.push(field)
    field = ''
    fieldStarted = false
    afterQuote = false
  }
  const pushRow = () => {
    pushField()
    const keepReading = visitor({ cells, sourceRow: rowStart }) !== false
    cells = []
    rowStart = line + 1
    return keepReading
  }

  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0
  for (; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
          afterQuote = true
        }
      } else {
        field += char
        if (char === '\n') line += 1
        else if (char === '\r' && text[index + 1] !== '\n') line += 1
      }
      continue
    }
    if (afterQuote) {
      if (char === ' ' || char === '\t') continue
      if (char === ',') {
        pushField()
        continue
      }
      if (char === '\r' || char === '\n') {
        if (char === '\r' && text[index + 1] === '\n') index += 1
        if (!pushRow()) return
        line += 1
        rowStart = line
        continue
      }
      throw new ScadaParseError(
        'malformed-csv',
        '带引号字段结束后出现了逗号或换行以外的字符。',
        line,
        index + 1,
      )
    }
    if (!fieldStarted && char === '"') {
      quoted = true
      fieldStarted = true
      continue
    }
    if (char === '"') {
      throw new ScadaParseError('malformed-csv', '未加引号的字段中出现了双引号。', line, index + 1)
    }
    if (char === ',') {
      pushField()
      continue
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      if (!pushRow()) return
      line += 1
      rowStart = line
      continue
    }
    fieldStarted = true
    field += char
  }
  if (quoted) {
    throw new ScadaParseError('malformed-csv', '文件结束时带引号字段尚未闭合。', line)
  }
  if (fieldStarted || afterQuote || cells.length > 0) pushRow()
}

/** RFC 4180 风格解析，同时接受未加引号的旧 SCADA 导出。 */
export function parseScadaCsvRows(text: string): CsvRow[] {
  const rows: CsvRow[] = []
  visitScadaCsvRows(text, (row) => {
    rows.push(row)
  })
  return rows
}

export function decodeScadaCsv(bytes: ArrayBuffer | Uint8Array): {
  text: string
  encoding: ScadaEncoding
} {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength === 0) throw new ScadaParseError('empty-file', 'SCADA CSV 文件为空。')
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), encoding: 'UTF-8' }
  } catch {
    try {
      return { text: new TextDecoder('gb18030', { fatal: true }).decode(data), encoding: 'GB18030' }
    } catch {
      throw new ScadaParseError(
        'unsupported-encoding',
        '文件既不是有效 UTF-8，也不能按 GB18030 无损解码；已停止解析，避免损坏中文证据。',
      )
    }
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function parseScadaTimestamp(value: string, sourceRow?: number): ScadaTimestamp {
  const original = value.trim()
  const match = original.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/,
  )
  if (!match) {
    throw new ScadaParseError('invalid-timestamp', `无法识别时间“${original}”。`, sourceRow)
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = secondText == null ? 0 : Number(secondText)
  const localTimeMs = Date.UTC(year, month - 1, day, hour, minute, second)
  const check = new Date(localTimeMs)
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day || check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second
  ) {
    throw new ScadaParseError('invalid-timestamp', `时间“${original}”包含无效日期或时刻。`, sourceRow)
  }
  return {
    original,
    canonical: `${yearText.padStart(4, '0')}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`,
    precisionMs: secondText == null ? 60_000 : 1_000,
    localTimeMs,
  }
}

function fileNameTimestamp(fileName: string): ScadaTimestamp | undefined {
  const match = fileName.match(/beforefault\d*_(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})\.csv$/i)
  if (!match) return undefined
  return parseScadaTimestamp(`${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`)
}

function cleanLabel(value: string): string {
  return value.trim().replace(/[：:]$/, '').trim()
}

function rowIsBlank(row: CsvRow): boolean {
  return row.cells.every((cell) => cell.trim() === '')
}

function rowFirst(row: CsvRow): string {
  return row.cells[0]?.trim() || ''
}

function isTrendHeader(row: CsvRow): boolean {
  const first = rowFirst(row)
  return (first === '采样时间' || first === '时间') && row.cells[1]?.trim() === '风机状态'
}

function isEventHeader(row: CsvRow): boolean {
  const values = row.cells.slice(0, 5).map((cell) => cell.trim())
  return values[0] === '报警时间' && values[1] === '风机号' && values[2] === '名称' &&
    values[3] === '刹车等级' && values[4] === 'item名称'
}

function metadataBefore(rows: CsvRow[], trendIndex: number): ScadaMetadata {
  const metadata: ScadaMetadata = { extra: [] }
  for (const row of rows.slice(0, trendIndex)) {
    if (rowIsBlank(row)) continue
    const key = cleanLabel(row.cells[0] || '')
    const value = (row.cells[1] || '').trim()
    if (!key && !value) continue
    if (key === '报表名称') {
      metadata.reportName = value
      metadata.reportNameRow = row.sourceRow
    } else if (key === '故障时刻') {
      metadata.faultTime = parseScadaTimestamp(value, row.sourceRow)
      metadata.faultTimeRow = row.sourceRow
    } else if (key === '故障风机') {
      metadata.turbine = value
      metadata.turbineRow = row.sourceRow
    } else {
      metadata.extra.push({ key, value, sourceRow: row.sourceRow })
    }
  }
  return metadata
}

function headerDefinition(rawName: string, index: number): Omit<ScadaTrendColumn, 'values' | 'missingCount' | 'invalidCount'> {
  const trimmed = rawName.trim()
  const match = trimmed.match(/^(.*?)[（(]([^（）()]*)[）)]\s*$/)
  return {
    index,
    rawName: trimmed,
    name: match?.[1].trim() || trimmed,
    unit: match?.[2].trim() || undefined,
  }
}

function mode(values: number[]): number | undefined {
  if (!values.length) return undefined
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0]
}

function parseTrend(rows: CsvRow[], trendIndex: number, eventIndex: number): ScadaTrend {
  const header = rows[trendIndex]
  const headers = header.cells.map((cell) => cell.trim())
  if (headers.length < 2) {
    throw new ScadaParseError('unsupported-format', 'SCADA 趋势表至少需要时间列和一个信号列。', header.sourceRow)
  }
  if (headers.some((cell) => cell === '')) {
    throw new ScadaParseError('unsupported-format', 'SCADA 趋势表头包含空列名，无法安全对齐信号。', header.sourceRow)
  }
  const dataRows = rows.slice(trendIndex + 1, eventIndex < 0 ? rows.length : eventIndex)
    .filter((row) => !rowIsBlank(row))
  if (!dataRows.length) {
    throw new ScadaParseError('unsupported-format', 'SCADA 趋势表没有任何数据行。', header.sourceRow)
  }
  for (const row of dataRows) {
    if (row.cells.length !== headers.length) {
      throw new ScadaParseError(
        'column-mismatch',
        `趋势第 ${row.sourceRow} 行有 ${row.cells.length} 列，表头为 ${headers.length} 列；已停止解析，避免信号错列。`,
        row.sourceRow,
      )
    }
  }

  const timestamps = dataRows.map((row) => parseScadaTimestamp(row.cells[0], row.sourceRow))
  const sourceRows = Uint32Array.from(dataRows.map((row) => row.sourceRow))
  const invalidCells: ScadaInvalidCell[] = []
  const columns = headers.slice(1).map((rawName, offset): ScadaTrendColumn => {
    const index = offset + 1
    const definition = headerDefinition(rawName, index)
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
          columnName: definition.name,
          rawValue,
          kind: 'missing',
        })
      } else if (!NUMBER.test(rawValue) || !Number.isFinite(Number(rawValue))) {
        values[rowIndex] = Number.NaN
        invalidCount += 1
        invalidCells.push({
          sourceRow: dataRows[rowIndex].sourceRow,
          columnIndex: index,
          columnName: definition.name,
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
  let gapCount = 0
  const positiveDeltas: number[] = []
  for (let index = 1; index < timestamps.length; index += 1) {
    const delta = timestamps[index].localTimeMs - timestamps[index - 1].localTimeMs
    if (delta === 0) duplicateTimestampCount += 1
    else if (delta < 0) reversedTimestampCount += 1
    else positiveDeltas.push(delta)
  }
  const allSecondPrecision = timestamps.every((timestamp) => timestamp.precisionMs === 1_000)
  const samplePeriodMs = allSecondPrecision ? mode(positiveDeltas) : undefined
  if (samplePeriodMs) {
    gapCount = positiveDeltas.filter((delta) => delta !== samplePeriodMs).length
  }
  return {
    headerRow: header.sourceRow,
    timeHeader: headers[0],
    timestamps,
    sourceRows,
    columns,
    samplePeriodMs,
    samplePeriodVerified: allSecondPrecision && samplePeriodMs != null,
    startTime: timestamps[0],
    endTime: timestamps.at(-1),
    invalidCells,
    duplicateTimestampCount,
    reversedTimestampCount,
    gapCount,
  }
}

function parseEvents(rows: CsvRow[], eventIndex: number): ScadaEventSection | undefined {
  if (eventIndex < 0) return undefined
  const header = rows[eventIndex]
  const events: ScadaAlarmEvent[] = []
  for (const row of rows.slice(eventIndex + 1)) {
    if (rowIsBlank(row)) continue
    if (row.cells.length < 5 || row.cells.slice(5).some((cell) => cell.trim() !== '')) {
      throw new ScadaParseError(
        'column-mismatch',
        `报警事件第 ${row.sourceRow} 行不能安全对应“时间、风机、名称、刹车等级、item 名称”五列。`,
        row.sourceRow,
      )
    }
    events.push({
      time: parseScadaTimestamp(row.cells[0], row.sourceRow),
      turbine: row.cells[1].trim(),
      name: row.cells[2].trim(),
      brakeLevel: row.cells[3].trim(),
      itemName: row.cells[4].trim(),
      sourceRow: row.sourceRow,
    })
  }
  return { headerRow: header.sourceRow, events }
}

function quality(code: DiagnosticQuality['code'], severity: DiagnosticQuality['severity'], message: string): DiagnosticQuality {
  return { code, severity, message }
}

function faultMarker(
  metadata: ScadaMetadata,
  fileClue: ScadaTimestamp | undefined,
  trend: ScadaTrend,
): ScadaFaultMarker | undefined {
  const time = metadata.faultTime || fileClue
  if (!time) return undefined
  let sampleIndex: number | undefined
  let exactSample = false
  const trendHasSecondPrecision = trend.timestamps.every((timestamp) => timestamp.precisionMs === 1_000)
  if (time.precisionMs === 1_000 && trendHasSecondPrecision) {
    const found = trend.timestamps.findIndex((timestamp) => timestamp.localTimeMs === time.localTimeMs)
    if (found >= 0) {
      sampleIndex = found
      exactSample = trend.timestamps[found].precisionMs === 1_000
    }
  } else {
    for (let index = trend.timestamps.length - 1; index >= 0; index -= 1) {
      const timestamp = trend.timestamps[index]
      if (Math.floor(timestamp.localTimeMs / 60_000) === Math.floor(time.localTimeMs / 60_000)) {
        sampleIndex = index
        break
      }
    }
  }
  return { time, source: metadata.faultTime ? 'metadata' : 'file-name-clue', sampleIndex, exactSample }
}

export function parseScadaBeforeFault(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  relativePath = fileName,
): ScadaBeforeFaultFile {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const decoded = decodeScadaCsv(data)
  const rows = parseScadaCsvRows(decoded.text)
  const trendIndex = rows.findIndex(isTrendHeader)
  if (trendIndex < 0) {
    throw new ScadaParseError(
      'unsupported-format',
      '未找到以“采样时间, 风机状态”开头的 SCADA 趋势表头。',
    )
  }
  const eventIndex = rows.findIndex((row, index) => index > trendIndex && isEventHeader(row))
  const metadata = metadataBefore(rows, trendIndex)
  const trend = parseTrend(rows, trendIndex, eventIndex)
  const eventSection = parseEvents(rows, eventIndex)
  const fileNameFaultTime = fileNameTimestamp(fileName)
  const marker = faultMarker(metadata, fileNameFaultTime, trend)
  const qualities: DiagnosticQuality[] = []

  if (decoded.encoding === 'GB18030') {
    qualities.push(quality(
      'encoding-fallback',
      'info',
      '文件不是 UTF-8，已按 GB18030 无损解码；中文字段保留原样。',
    ))
  }
  if (!metadata.faultTime || !metadata.turbine) {
    qualities.push(quality(
      'metadata-missing',
      'warning',
      !metadata.faultTime && fileNameFaultTime
        ? '文件缺少报表故障时刻；故障标记仅采用文件名时间线索，不当作报表内部事实。'
        : '文件缺少故障时刻或故障风机元数据，不能假定文件名已完整替代。',
    ))
  }
  if (!trend.samplePeriodVerified) {
    qualities.push(quality(
      'sampling-uncertain',
      'warning',
      trend.timestamps.some((timestamp) => timestamp.precisionMs === 60_000)
        ? '采样时间只记录到分钟；同一分钟内各行顺序可信，但不能据此伪造逐行秒时刻。'
        : '无法从相邻时间戳验证稳定采样周期。',
    ))
  }
  const missingCount = trend.invalidCells.filter((cell) => cell.kind === 'missing').length
  const invalidCount = trend.invalidCells.length - missingCount
  if (missingCount) qualities.push(quality('missing-value', 'warning', `趋势表有 ${missingCount} 个空值，已保留为缺失值。`))
  if (invalidCount) qualities.push(quality('nonnumeric-value', 'warning', `趋势表有 ${invalidCount} 个非数值，未参与统计。`))
  if (trend.duplicateTimestampCount && trend.timestamps.every((time) => time.precisionMs === 1_000)) {
    qualities.push(quality('sample-duplicate', 'warning', `发现 ${trend.duplicateTimestampCount} 个重复秒时间戳。`))
  }
  if (trend.reversedTimestampCount) {
    qualities.push(quality('time-reversal', 'warning', `趋势时间有 ${trend.reversedTimestampCount} 次倒序。`))
  }
  if (trend.gapCount) {
    qualities.push(quality('time-gap', 'warning', `趋势时间有 ${trend.gapCount} 处不符合主要采样间隔。`))
  }
  if (!eventSection) {
    qualities.push(quality('event-section-missing', 'warning', '文件没有可识别的 SCADA 报警事件区；仍可分析趋势。'))
  }
  if (metadata.faultTime && fileNameFaultTime) {
    const difference = Math.abs(metadata.faultTime.localTimeMs - fileNameFaultTime.localTimeMs)
    if (difference >= metadata.faultTime.precisionMs) {
      qualities.push(quality(
        'time-conflict',
        'warning',
        `报表故障时刻与文件名线索相差 ${Math.round(difference / 1_000)} 秒；以报表内部元数据为主并保留冲突。`,
      ))
    }
  }
  if (marker && marker.sampleIndex == null) {
    qualities.push(quality('time-conflict', 'warning', '声明的故障时刻不在趋势时间范围内。'))
  }
  qualities.unshift(quality('valid', 'info', `已解析 ${trend.timestamps.length} 行趋势和 ${eventSection?.events.length ?? 0} 条报警事件。`))

  const eventTurbines = new Set(eventSection?.events.map((event) => event.turbine).filter(Boolean))
  const turbine = metadata.turbine || (eventTurbines.size === 1 ? [...eventTurbines][0] : undefined)
  return {
    fileName,
    relativePath,
    byteLength: data.byteLength,
    encoding: decoded.encoding,
    metadata,
    fileNameFaultTime,
    faultMarker: marker,
    turbine,
    trend,
    eventSection,
    qualities,
  }
}

export interface ScadaColumnStatistics {
  minimum?: number
  maximum?: number
  first?: number
  last?: number
  change?: number
  validCount: number
}

export function scadaColumnStatistics(column: ScadaTrendColumn): ScadaColumnStatistics {
  const valid = [...column.values].filter(Number.isFinite)
  const first = valid[0]
  const last = valid.at(-1)
  return {
    minimum: column.minimum,
    maximum: column.maximum,
    first,
    last,
    change: first == null || last == null ? undefined : last - first,
    validCount: valid.length,
  }
}

export interface ScadaPhaseImbalance {
  label: string
  maximumPercent?: number
  atSample?: number
  sourceRow?: number
}

/** 三相不平衡只作描述性统计：max(|相值-三相均值|)/|三相均值|。 */
export function scadaPhaseImbalance(
  file: ScadaBeforeFaultFile,
  kind: 'voltage' | 'current',
): ScadaPhaseImbalance {
  const names = kind === 'voltage' ? ['l1电压', 'l2电压', 'l3电压'] : ['l1电流', 'l2电流', 'l3电流']
  const columns = names.map((name) => file.trend.columns.find((column) => column.name.toLowerCase() === name.toLowerCase()))
  if (columns.some((column) => !column)) return { label: kind === 'voltage' ? '三相电压' : '三相电流' }
  let maximumPercent = Number.NEGATIVE_INFINITY
  let atSample: number | undefined
  for (let sample = 0; sample < file.trend.timestamps.length; sample += 1) {
    const values = columns.map((column) => column!.values[sample])
    if (values.some((value) => !Number.isFinite(value))) continue
    const mean = values.reduce((sum, value) => sum + value, 0) / 3
    if (Math.abs(mean) < Number.EPSILON) continue
    const percent = Math.max(...values.map((value) => Math.abs(value - mean))) / Math.abs(mean) * 100
    if (percent > maximumPercent) {
      maximumPercent = percent
      atSample = sample
    }
  }
  return {
    label: kind === 'voltage' ? '三相电压' : '三相电流',
    maximumPercent: Number.isFinite(maximumPercent) ? maximumPercent : undefined,
    atSample,
    sourceRow: atSample == null ? undefined : file.trend.sourceRows[atSample],
  }
}
