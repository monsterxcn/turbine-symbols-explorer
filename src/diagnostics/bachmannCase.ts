import type {
  BachmannAlarmFile,
  BachmannNumericFile,
  BachmannStateFile,
} from './bachmann'
import type { BachmannWorkerResult } from './workerProtocol'

export interface BachmannCaseWarning {
  code: 'mixed-years' | 'multiple-case-directories' | 'folder-date-mismatch' | 'overlap' | 'clock-reversal'
  severity: 'warning' | 'error'
  message: string
  sourceFiles: string[]
}

interface NamedTimestamp {
  sourceFile: string
  milliseconds: number
  year: number
}

interface Segment {
  kind: 'alarm' | 'state' | 'pitch' | 'trip' | 'stats'
  sourceFile: string
  start: number
  end: number
}

const LOG_NAME_TIME = /(?:^|[\\/])(?:Alarm|State|Pitch|Trip|Stats)_(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})(?:_|\.)/i
const FOLDER_NAME_TIME = /(?:^|[\\/])(\d{4})-(\d{2})-(\d{2})[ _](\d{2})-(\d{2})-(\d{2})(?:\s[^\\/]*)?(?:[\\/]|$)/

function timestamp(parts: RegExpMatchArray): number | undefined {
  const values = parts.slice(1, 7).map(Number)
  const [year, month, day, hour, minute, second] = values
  if (values.some((value) => !Number.isInteger(value))) return undefined
  const result = Date.UTC(year, month - 1, day, hour, minute, second)
  const check = new Date(result)
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day || check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second
  ) return undefined
  return result
}

export function bachmannLogNameTimestamp(sourceFile: string): NamedTimestamp | undefined {
  const match = sourceFile.match(LOG_NAME_TIME)
  if (!match) return undefined
  const milliseconds = timestamp(match)
  if (milliseconds == null) return undefined
  return { sourceFile, milliseconds, year: Number(match[1]) }
}

function recordSegment(
  kind: Segment['kind'],
  file: BachmannAlarmFile | BachmannStateFile,
): Segment | undefined {
  if (!file.records.length) return undefined
  if (file.qualities.some((quality) => quality.code === 'time-conflict')) return undefined
  const times = file.records.map((record) => record.controllerLocalMilliseconds)
  return {
    kind,
    sourceFile: file.sourceFile,
    start: Math.min(...times),
    end: Math.max(...times),
  }
}

function numericSegment(file: BachmannNumericFile): Segment | undefined {
  if (!file.records.length) return undefined
  const absoluteTimes = file.records
    .map((record) => record.controllerLocalTimestamp ? record.originalTime : undefined)
    .filter((value): value is number => value != null)
  if (absoluteTimes.length) {
    return {
      kind: file.kind,
      sourceFile: file.sourceFile,
      start: Math.min(...absoluteTimes),
      end: Math.max(...absoluteTimes),
    }
  }
  // Pitch 的时间字段在真实样本中可能全部为 0。文件名可用于年份/目录审计，
  // 但不足以证明每行的采样间隔或文件覆盖范围，因此不参与重叠判断。
  return undefined
}

function uniqueFiles(files: string[]): string[] {
  return [...new Set(files)]
}

function parentDirectory(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const separator = normalized.lastIndexOf('/')
  return separator < 0 ? '' : normalized.slice(0, separator)
}

/**
 * 审计一个导入批次的文件边界。这里只报告风险，不重排、不拼接，也不改写原始时间。
 */
export function auditBachmannCase(
  relativePaths: string[],
  result: BachmannWorkerResult,
): BachmannCaseWarning[] {
  const warnings: BachmannCaseWarning[] = []
  const named = relativePaths
    .map(bachmannLogNameTimestamp)
    .filter((item): item is NamedTimestamp => item != null)
  const symbolDirectories = new Set(relativePaths
    .filter((path) => /(?:^|[\\/])symbols(?:[^\\/]*)\.xml$/i.test(path))
    .map(parentDirectory))
  const caseDirectories = [...new Set(named.map((item) => parentDirectory(item.sourceFile)))]
    .filter((directory) => directory && symbolDirectories.has(directory))
  if (caseDirectories.length > 1) {
    const sourceFiles = named.filter((item) => caseDirectories.includes(parentDirectory(item.sourceFile))).map((item) => item.sourceFile)
    warnings.push({
      code: 'multiple-case-directories',
      severity: 'error',
      message: `导入内容包含 ${caseDirectories.length} 个各自带 symbols.xml 的巴赫曼记录目录。当前不会把不同目录的日志合并为同一次故障，请拆分案例。`,
      sourceFiles,
    })
  }
  const years = [...new Set(named.map((item) => item.year))].sort()
  if (years.length > 1) {
    warnings.push({
      code: 'mixed-years',
      severity: 'error',
      message: `导入的巴赫曼日志横跨 ${years.join('、')} 年。各文件将保持独立，不能把它们静默合并为同一次故障序列。`,
      sourceFiles: named.map((item) => item.sourceFile),
    })
  }

  const mismatched: string[] = []
  for (const item of named) {
    const folderMatch = item.sourceFile.match(FOLDER_NAME_TIME)
    const folderTime = folderMatch && timestamp(folderMatch)
    if (folderTime != null && Math.abs(item.milliseconds - folderTime) >= 24 * 60 * 60 * 1000) {
      mismatched.push(item.sourceFile)
    }
  }
  if (mismatched.length) {
    warnings.push({
      code: 'folder-date-mismatch',
      severity: 'warning',
      message: `${mismatched.length} 个日志文件的记录日期与导出文件夹日期相差至少 24 小时。文件夹日期只能视为导出时间，不能代替控制器记录时间。`,
      sourceFiles: uniqueFiles(mismatched),
    })
  }

  const parsed = [
    ...result.alarms.map((file) => recordSegment('alarm', file)),
    ...result.states.map((file) => recordSegment('state', file)),
    ...result.pitch.map(numericSegment),
    ...result.trip.map(numericSegment),
    ...result.stats.map(numericSegment),
  ].filter((segment): segment is Segment => segment != null)

  for (const kind of ['alarm', 'state', 'pitch', 'trip', 'stats'] as const) {
    const segments = parsed.filter((segment) => segment.kind === kind).sort((a, b) => a.start - b.start)
    for (let index = 1; index < segments.length; index += 1) {
      const previous = segments[index - 1]
      const current = segments[index]
      if (current.start <= previous.end) {
        warnings.push({
          code: 'overlap',
          severity: 'warning',
          message: `${kind.toUpperCase()} 日志“${previous.sourceFile}”与“${current.sourceFile}”时间范围重叠；已保留两个文件边界，不自动去重或拼接。`,
          sourceFiles: [previous.sourceFile, current.sourceFile],
        })
      }
    }
  }

  const reversed = [
    ...result.alarms,
    ...result.states,
    ...result.pitch,
    ...result.trip,
    ...result.stats,
  ].filter((file) => file.qualities.some((quality) => quality.code === 'time-conflict'))
  if (reversed.length) {
    warnings.push({
      code: 'clock-reversal',
      severity: 'error',
      message: `${reversed.length} 个日志文件内部出现时间回退。原记录顺序已保留，在人工确认时钟问题前不参与自动跨文件排序。`,
      sourceFiles: reversed.map((file) => file.sourceFile),
    })
  }
  return warnings
}
