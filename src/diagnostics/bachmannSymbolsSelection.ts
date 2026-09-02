import type { DiagnosticSourceKind } from './types'

export interface BachmannPathReference {
  relativePath: string
  kind: DiagnosticSourceKind
}

export interface BachmannSymbolsSelection {
  symbolsPath?: string
  error?: string
}

function normalizedPath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '')
}

function directory(value: string): string {
  const path = normalizedPath(value)
  const separator = path.lastIndexOf('/')
  return separator < 0 ? '' : path.slice(0, separator)
}

/**
 * 为每份巴赫曼二进制选择可证明属于同一目录的 symbols。
 * 单次只导入一份 symbols 时保留原有便利行为；出现多份时必须同目录唯一匹配，
 * 不能按文件顺序或相似名称猜测程序版本。
 */
export function selectBachmannSymbolsByPath(
  files: BachmannPathReference[],
): Map<string, BachmannSymbolsSelection> {
  const symbols = files.filter((file) => file.kind === 'bachmann-symbols')
  const logs = files.filter((file) => /^bachmann-(alarm|state|pitch|trip|stats)$/.test(file.kind))
  const selection = new Map<string, BachmannSymbolsSelection>()

  for (const log of logs) {
    const sameDirectory = symbols.filter((candidate) => directory(candidate.relativePath) === directory(log.relativePath))
    if (sameDirectory.length === 1) {
      selection.set(log.relativePath, { symbolsPath: sameDirectory[0].relativePath })
    } else if (sameDirectory.length > 1) {
      selection.set(log.relativePath, {
        error: `同一目录有 ${sameDirectory.length} 个 symbols.xml 候选，无法安全确定“${log.relativePath}”对应的程序版本。`,
      })
    } else if (symbols.length === 1) {
      selection.set(log.relativePath, { symbolsPath: symbols[0].relativePath })
    } else if (symbols.length === 0) {
      selection.set(log.relativePath, {
        error: `“${log.relativePath}”需要同一程序版本的 symbols.xml；当前未找到。`,
      })
    } else {
      selection.set(log.relativePath, {
        error: `当前有 ${symbols.length} 个 symbols.xml，但“${log.relativePath}”所在目录没有唯一匹配；请按故障案例分开导入或保留同目录结构。`,
      })
    }
  }
  return selection
}
