import type {
  DiagnosticQuality,
  DiagnosticSource,
  DiagnosticSourceKind,
} from './types'

export interface FileDescriptor {
  name: string
  size: number
  relativePath?: string
  lastModified?: number
  /** 文件开头的少量文本；CSV/HTML/TXT 无法仅凭名称区分时使用。 */
  textHead?: string
}

export interface DiagnosticPathDescriptor {
  name: string
  /** 目录导入时浏览器提供的原始相对路径。 */
  relativePath?: string
}

/** Worker 预检所需的最小本地 File 能力，便于对读取失败进行独立回归测试。 */
export interface InspectableDiagnosticFile {
  name: string
  size: number
  lastModified: number
  arrayBuffer(): Promise<ArrayBuffer>
}

const BACHMANN_BIN: Array<[RegExp, DiagnosticSourceKind]> = [
  [/^alarm_.+\.bin$/i, 'bachmann-alarm'],
  [/^state_.+\.bin$/i, 'bachmann-state'],
  [/^pitch_.+\.bin$/i, 'bachmann-pitch'],
  [/^trip_.+\.bin$/i, 'bachmann-trip'],
  [/^stats_.+\.bin$/i, 'bachmann-stats'],
]

const CONVERTED_LOG = /^(alarmlog|statelog|pitchlog|triplog|statslog)(\.|$)/i

function recognizeCsv(name: string, textHead = ''): DiagnosticSourceKind {
  if (/^beforefault\d*_/i.test(name) || /故障.{0,3}分钟/i.test(name)) {
    return 'scada-before-fault'
  }
  const normalized = textHead.toLowerCase()
  const lines = textHead.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
  const fastFoolsTwoRow = lines.length >= 2 && lines[0].startsWith(',') && lines[1].startsWith(',') &&
    /(?:^|,)\s*(?:INS\d{3}\.)?UNIT\.[A-Z0-9_]+/i.test(lines[1])
  const singlePointHistory = /^(?:采样时间|时间),/i.test(lines[0] ?? '') &&
    /(?:^|,)\s*(?:INS\d{3}\.)?UNIT\.[A-Z0-9_]+/i.test(lines[0] ?? '')
  if (
    fastFoolsTwoRow || singlePointHistory ||
    /fastfools|exporthisdata|历史数据/.test(`${name.toLowerCase()} ${normalized}`) ||
    (/time|时间/.test(normalized) && /value|数值|平均值|风速|功率/.test(normalized))
  ) {
    return 'history-export'
  }
  return 'unknown'
}

export function recognizeDiagnosticKind(file: FileDescriptor): DiagnosticSourceKind {
  const name = file.name.trim()
  if (/\.flt$/i.test(name)) return 'observer-fault'
  if (/\.dev$/i.test(name)) return 'observer-device-definition'
  if (/^symbols.*\.xml$/i.test(name)) return 'bachmann-symbols'
  for (const [pattern, kind] of BACHMANN_BIN) {
    if (pattern.test(name)) return kind
  }
  if (CONVERTED_LOG.test(name) && /(?:\.(?:html?|txt))?$/i.test(name)) return 'bachmann-converted-log'
  if (/\.csv$/i.test(name)) return recognizeCsv(name, file.textHead)
  if (/\.qli$/i.test(name)) {
    const head = (file.textHead || '').toUpperCase()
    if (head.includes('@FIELDS') && /@(HIS_GROUP_DF|ITEM_HIS_DF|ITEM_DF|ITEM_HISTORY)/.test(head)) {
      return 'history-cache'
    }
  }
  return 'unknown'
}

export function sourceId(relativePath: string, size: number, lastModified?: number): string {
  // 内容哈希会在异步读取后替换它；导入阶段先生成稳定、无隐私泄露的本地标识。
  let hash = 2166136261
  const value = `${relativePath}\u0000${size}\u0000${lastModified ?? 0}`
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `source-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function diagnosticPathKey(path: string): string {
  // Windows 文件选择器不区分路径大小写，反斜杠目录也应与浏览器目录导入的一致。
  return path.replaceAll('\\', '/').toLocaleLowerCase()
}

/**
 * 单文件选择不会提供 webkitRelativePath。为同名文件生成稳定的虚拟目录，
 * 以避免来源 ID、Worker 结果和案例归组误认为它们是同一份来源。
 */
export function uniqueDiagnosticRelativePaths(
  files: readonly DiagnosticPathDescriptor[],
  existingRelativePaths: Iterable<string> = [],
): string[] {
  const occupied = new Set([...existingRelativePaths].map(diagnosticPathKey))
  return files.map((file) => {
    const candidate = file.relativePath || file.name
    const candidateKey = diagnosticPathKey(candidate)
    if (!occupied.has(candidateKey)) {
      occupied.add(candidateKey)
      return candidate
    }

    const baseName = candidate.replace(/^.*[\\/]/, '') || file.name
    for (let itemNumber = 2; ; itemNumber += 1) {
      const allocated = `导入项 ${itemNumber}/${baseName}`
      const allocatedKey = diagnosticPathKey(allocated)
      if (!occupied.has(allocatedKey)) {
        occupied.add(allocatedKey)
        return allocated
      }
    }
  })
}

export function recognizeDiagnosticSource(file: FileDescriptor): DiagnosticSource {
  const relativePath = file.relativePath || file.name
  const kind = recognizeDiagnosticKind(file)
  const qualities: DiagnosticQuality[] = []
  if (file.size === 0) {
    qualities.push({ code: 'empty-file', severity: 'error', message: '文件为空，无法作为诊断证据。' })
  } else if (kind === 'unknown') {
    qualities.push({
      code: 'unsupported-format',
      severity: 'warning',
      message: '暂时无法识别此文件；文件会保留在案例中，但不会据此生成诊断结论。',
    })
  } else {
    qualities.push({ code: 'valid', severity: 'info', message: '文件类型已识别，等待解析。' })
  }
  return {
    id: sourceId(relativePath, file.size, file.lastModified),
    name: file.name,
    relativePath,
    kind,
    size: file.size,
    lastModified: file.lastModified,
    qualities,
  }
}

export function observerDefinitionIdFromName(name: string): string | undefined {
  const match = name.match(/^(?:afe|inu)_v\d+\.\d+(?:\.dev)?$/i)
  return match ? name.replace(/\.dev$/i, '').toLowerCase() : undefined
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function withoutValidQuality(source: DiagnosticSource): DiagnosticQuality[] {
  return source.qualities.filter((quality) => quality.code !== 'valid')
}

function readFailureMessage(reason: unknown): string {
  const detail = reason instanceof Error && reason.message ? `：${reason.message}` : ''
  return `无法读取文件内容，已保留该来源但不会用于诊断${detail}`
}

/**
 * 在 Worker 中逐文件预检。读取失败只影响当前来源；哈希失败不会阻止后续格式解析，
 * 但不会把没有内容指纹的同名文件当作已完成精确去重。
 */
export async function inspectDiagnosticFile(
  file: InspectableDiagnosticFile,
  relativePath: string,
  contentHasher: (bytes: ArrayBuffer) => Promise<string> = sha256Hex,
): Promise<DiagnosticSource> {
  let bytes: ArrayBuffer | undefined
  try {
    if (file.size > 0) bytes = await file.arrayBuffer()
  } catch (reason) {
    const source = recognizeDiagnosticSource({
      name: file.name,
      size: file.size,
      relativePath,
      lastModified: file.lastModified,
    })
    return {
      ...source,
      analysisStatus: 'failed',
      qualities: [
        ...withoutValidQuality(source),
        { code: 'source-read-failed', severity: 'error', message: readFailureMessage(reason) },
      ],
    }
  }

  const textHead = bytes && /\.(csv|txt|html?|xml|dev|qli)$/i.test(file.name)
    ? new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16 * 1024)))
    : ''
  const source = recognizeDiagnosticSource({
    name: file.name,
    size: file.size,
    relativePath,
    lastModified: file.lastModified,
    textHead,
  })
  if (!bytes) return source
  try {
    return { ...source, sha256: await contentHasher(bytes) }
  } catch (reason) {
    const detail = reason instanceof Error && reason.message ? `：${reason.message}` : ''
    return {
      ...source,
      qualities: [
        ...withoutValidQuality(source),
        {
          code: 'content-hash-unavailable',
          severity: 'warning',
          message: `内容指纹计算失败，无法据此确认精确重复文件${detail}`,
        },
      ],
    }
  }
}

export function markExactDuplicates(sources: DiagnosticSource[]): DiagnosticSource[] {
  const firstByHash = new Map<string, DiagnosticSource>()
  return sources.map((source) => {
    if (!source.sha256) return source
    const first = firstByHash.get(source.sha256)
    if (!first) {
      firstByHash.set(source.sha256, source)
      return source
    }
    return {
      ...source,
      qualities: [
        ...withoutValidQuality(source),
        {
          code: 'duplicate',
          severity: 'warning',
          message: `内容与“${first.name}”完全相同，分析时只计入一次。`,
        },
      ],
    }
  })
}
