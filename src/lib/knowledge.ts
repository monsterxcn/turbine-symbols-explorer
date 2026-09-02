export interface KnowledgeChunk {
  id: string
  relativePath: string
  name: string
  category: string
  extension: string
  sha256: string
  locator: string
  offset?: number
  text: string
  contentSource?: 'ocr'
  ocr?: KnowledgeOcrChunkProvenance
}

export interface KnowledgeOcrChunkProvenance {
  engine: string
  engineVersion: string
  languages: string[]
  page: number
  meanConfidence: number
  reviewed: boolean
}

export interface KnowledgeOcrFileSummary {
  engine: string
  engineVersion: string
  languages: string[]
  sourcePages: number
  importedPages: number
  reviewedPages: number
  complete: boolean
  minimumMeanConfidence: number
}

export interface KnowledgeManifestFile {
  relativePath: string
  name: string
  category: string
  extension: string
  size?: number
  modified?: string
  sha256?: string
  extraction?: string
  chunkCount?: number
  error?: string
  retryable?: boolean
  duplicateGroup?: string
  duplicateOf?: string
  canonicalDocumentKey?: string
  versionClues?: Array<{ value: string; source: 'file-name' | 'extracted-text'; locator: string }>
  ocr?: KnowledgeOcrFileSummary
}

export interface KnowledgeNearDuplicateCandidate {
  id: string
  leftPath: string
  rightPath: string
  overlapEstimate: number
  leftFeatureCount?: number
  rightFeatureCount?: number
  basis: string
  requiresReview: true
}

export interface KnowledgeVersionReviewCandidate {
  id: string
  kind: 'version-difference-candidate' | 'version-conflict-candidate'
  canonicalDocumentKey: string
  leftPath: string
  rightPath: string
  leftVersionClues: string[]
  rightVersionClues: string[]
  basis: string
  reason: string
  requiresReview: true
}

export interface KnowledgeManifest {
  schemaVersion: number
  generatedAt?: string
  sourceRootLabel?: string
  privacy?: string
  filesScanned?: number
  filesIndexed?: number
  chunkCount?: number
  totalBytes?: number
  extractionCounts?: Record<string, number>
  duplicateGroups?: number
  duplicateFiles?: number
  nearDuplicateCandidates?: KnowledgeNearDuplicateCandidate[]
  nearDuplicateCandidateCount?: number
  nearDuplicateCandidatesTruncated?: boolean
  versionReviewCandidates?: KnowledgeVersionReviewCandidate[]
  versionReviewCandidateCount?: number
  versionReviewCandidatesTruncated?: boolean
  files?: KnowledgeManifestFile[]
  chunksFile?: string
  chunksFiles?: Array<{ name: string; bytes: number; chunkCount: number }>
  ocrImport?: {
    schemaVersion: number
    sourceFile: string
    sidecarSha256: string
    engine: string
    engineVersion: string
    languages: string[]
    documentCount: number
    pageCount: number
  } | null
}

export interface KnowledgeIndex {
  manifest: KnowledgeManifest
  chunks: KnowledgeChunk[]
  loadedAt: number
  loadedChunkCount: number
  loadedShardNames: string[]
  complete: boolean
}

export interface KnowledgeHit {
  chunk: KnowledgeChunk
  score: number
}

/** 浏览器 File 的最小结构；测试可用 Blob 构造，不依赖 File 全局对象。 */
export interface KnowledgePackageFile {
  name: string
  size: number
  text(): Promise<string>
  stream(): ReadableStream<Uint8Array>
}

// 完整 v2 本地资料包约为 180.7 MiB。流式读取避免复制分片文本，但仍保留审慎的总量上限。
const MAX_PACKAGE_BYTES = 192 * 1024 * 1024
const MAX_CHUNKS = 300_000

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`知识包 ${field} 缺失或不是文本。`)
  return value
}

function asReviewStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(`知识包 ${field} 必须是非空文本数组。`)
  }
  return value
}

function asStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.length || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(`知识包 ${field} 必须是非空文本数组。`)
  }
  return value
}

function asUnitInterval(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`知识包 ${field} 必须是 0 到 1 之间的有限数值。`)
  }
  return value
}

function validateOcrFileSummary(value: unknown, field: string): KnowledgeOcrFileSummary {
  if (!value || typeof value !== 'object') throw new Error(`知识包 ${field} OCR 来源信息缺失。`)
  const ocr = value as Partial<KnowledgeOcrFileSummary>
  const importedPages = ocr.importedPages
  const sourcePages = ocr.sourcePages
  const reviewedPages = ocr.reviewedPages
  if (!Number.isInteger(sourcePages) || (sourcePages as number) < 1) {
    throw new Error(`知识包 ${field}.sourcePages 必须是正整数。`)
  }
  if (!Number.isInteger(importedPages) || (importedPages as number) < 1) {
    throw new Error(`知识包 ${field}.importedPages 必须是正整数。`)
  }
  if ((importedPages as number) > (sourcePages as number)) {
    throw new Error(`知识包 ${field}.importedPages 不能超过 sourcePages。`)
  }
  if (!Number.isInteger(reviewedPages) || (reviewedPages as number) < 0 || (reviewedPages as number) > (importedPages as number)) {
    throw new Error(`知识包 ${field}.reviewedPages 必须在 0 到 importedPages 之间。`)
  }
  if (typeof ocr.complete !== 'boolean' || ocr.complete !== (importedPages === sourcePages)) {
    throw new Error(`知识包 ${field}.complete 必须与页数覆盖一致。`)
  }
  return {
    engine: asString(ocr.engine, `${field}.engine`),
    engineVersion: asString(ocr.engineVersion, `${field}.engineVersion`),
    languages: asStringArray(ocr.languages, `${field}.languages`),
    sourcePages: sourcePages as number,
    importedPages: importedPages as number,
    reviewedPages: reviewedPages as number,
    complete: ocr.complete,
    minimumMeanConfidence: asUnitInterval(ocr.minimumMeanConfidence, `${field}.minimumMeanConfidence`),
  }
}

function parseOcrChunkProvenance(value: unknown, field: string): KnowledgeOcrChunkProvenance {
  if (!value || typeof value !== 'object') throw new Error(`知识包 ${field} OCR 来源信息缺失。`)
  const ocr = value as Partial<KnowledgeOcrChunkProvenance>
  if (typeof ocr.reviewed !== 'boolean') throw new Error(`知识包 ${field}.reviewed 必须是布尔值。`)
  if (!Number.isInteger(ocr.page) || (ocr.page as number) < 1) throw new Error(`知识包 ${field}.page 必须是正整数。`)
  return {
    engine: asString(ocr.engine, `${field}.engine`),
    engineVersion: asString(ocr.engineVersion, `${field}.engineVersion`),
    languages: asStringArray(ocr.languages, `${field}.languages`),
    page: ocr.page as number,
    meanConfidence: asUnitInterval(ocr.meanConfidence, `${field}.meanConfidence`),
    reviewed: ocr.reviewed,
  }
}

function validateAuditCount(value: unknown, field: string, minimum: number): void {
  if (value == null) return
  if (!Number.isInteger(value) || (value as number) < minimum) {
    throw new Error(`知识包 ${field} 必须是不小于 ${minimum} 的整数。`)
  }
}

function validateV2Audit(manifest: KnowledgeManifest): void {
  if (!Array.isArray(manifest.files)) throw new Error('知识包 schema v2 缺少 files 文件清单。')
  const paths = new Set<string>()
  for (const [index, file] of manifest.files.entries()) {
    const path = asString(file?.relativePath, `files[${index}].relativePath`)
    if (paths.has(path)) throw new Error(`知识包 files 中 relativePath 重复：${path}。`)
    paths.add(path)
    if (file.extraction === 'ocr-extracted' || file.extraction === 'partial-ocr') {
      if (!file.sha256 || !/^[0-9a-f]{64}$/i.test(file.sha256)) {
        throw new Error(`知识包 files[${index}] OCR 文件缺少有效 SHA-256。`)
      }
      if (!Number.isInteger(file.chunkCount) || (file.chunkCount as number) < 1) {
        throw new Error(`知识包 files[${index}] OCR 文件 chunkCount 必须是正整数。`)
      }
      file.ocr = validateOcrFileSummary(file.ocr, `files[${index}].ocr`)
      if ((file.extraction === 'ocr-extracted') !== file.ocr.complete) {
        throw new Error(`知识包 files[${index}] OCR 提取状态与页数覆盖不一致。`)
      }
    } else if (file.ocr != null) {
      throw new Error(`知识包 files[${index}] 只有 ocr-extracted 文件可以包含 OCR 来源信息。`)
    }
  }

  if (manifest.ocrImport != null) {
    const value = manifest.ocrImport
    if (value.schemaVersion !== 1) throw new Error('知识包 ocrImport.schemaVersion 必须为 1。')
    asString(value.sourceFile, 'ocrImport.sourceFile')
    const sidecarHash = asString(value.sidecarSha256, 'ocrImport.sidecarSha256')
    if (!/^[0-9a-f]{64}$/i.test(sidecarHash)) throw new Error('知识包 ocrImport.sidecarSha256 必须是 64 位十六进制。')
    asString(value.engine, 'ocrImport.engine')
    asString(value.engineVersion, 'ocrImport.engineVersion')
    asStringArray(value.languages, 'ocrImport.languages')
    if (!Number.isInteger(value.documentCount) || value.documentCount < 0) {
      throw new Error('知识包 ocrImport.documentCount 必须是非负整数。')
    }
    if (!Number.isInteger(value.pageCount) || value.pageCount < 0) {
      throw new Error('知识包 ocrImport.pageCount 必须是非负整数。')
    }
    const ocrFiles = manifest.files.filter((file) => file.extraction === 'ocr-extracted' || file.extraction === 'partial-ocr')
    const importedPages = ocrFiles.reduce((sum, file) => sum + (file.ocr?.importedPages ?? 0), 0)
    if (value.documentCount !== ocrFiles.length || value.pageCount !== importedPages) {
      throw new Error('知识包 ocrImport 的文件或页数与 manifest.files 不一致。')
    }
    for (const file of ocrFiles) {
      const sameLanguages = file.ocr?.languages.length === value.languages.length
        && file.ocr.languages.every((language, index) => language === value.languages[index])
      if (file.ocr?.engine !== value.engine || file.ocr.engineVersion !== value.engineVersion || !sameLanguages) {
        throw new Error(`知识包 OCR 文件 ${file.relativePath} 的引擎或语言与 ocrImport 不一致。`)
      }
    }
  } else if (manifest.files.some((file) => file.extraction === 'ocr-extracted' || file.extraction === 'partial-ocr')) {
    throw new Error('知识包包含 OCR 文件但缺少 ocrImport 摘要。')
  }

  const seenIds = new Set<string>()
  const validatePaths = (candidate: { id: string; leftPath: string; rightPath: string }, label: string) => {
    if (seenIds.has(candidate.id)) throw new Error(`知识包审计候选 id 重复：${candidate.id}。`)
    seenIds.add(candidate.id)
    if (candidate.leftPath === candidate.rightPath) throw new Error(`知识包 ${label} 不能引用同一文件两次。`)
    for (const path of [candidate.leftPath, candidate.rightPath]) {
      if (!paths.has(path)) throw new Error(`知识包 ${label} 引用不存在的文件：${path}。`)
    }
  }

  if (manifest.nearDuplicateCandidatesTruncated != null && typeof manifest.nearDuplicateCandidatesTruncated !== 'boolean') {
    throw new Error('知识包 nearDuplicateCandidatesTruncated 必须是布尔值。')
  }
  if (manifest.versionReviewCandidatesTruncated != null && typeof manifest.versionReviewCandidatesTruncated !== 'boolean') {
    throw new Error('知识包 versionReviewCandidatesTruncated 必须是布尔值。')
  }
  validateAuditCount(manifest.nearDuplicateCandidateCount, 'nearDuplicateCandidateCount', manifest.nearDuplicateCandidates?.length ?? 0)
  validateAuditCount(manifest.versionReviewCandidateCount, 'versionReviewCandidateCount', manifest.versionReviewCandidates?.length ?? 0)

  for (const [index, candidate] of (manifest.nearDuplicateCandidates ?? []).entries()) {
    const value = candidate as Partial<KnowledgeNearDuplicateCandidate>
    const label = `nearDuplicateCandidates[${index}]`
    const overlap = value.overlapEstimate
    if (typeof overlap !== 'number' || !Number.isFinite(overlap) || overlap < 0 || overlap > 1) {
      throw new Error(`知识包 ${label}.overlapEstimate 重叠估计必须在 0 到 1 之间。`)
    }
    if (value.requiresReview !== true) throw new Error(`知识包 ${label} 必须标记 requiresReview=true。`)
    const candidateId = asString(value.id, `${label}.id`)
    const leftPath = asString(value.leftPath, `${label}.leftPath`)
    const rightPath = asString(value.rightPath, `${label}.rightPath`)
    asString(value.basis, `${label}.basis`)
    validatePaths({ id: candidateId, leftPath, rightPath }, label)
  }

  for (const [index, candidate] of (manifest.versionReviewCandidates ?? []).entries()) {
    const value = candidate as Partial<KnowledgeVersionReviewCandidate>
    const label = `versionReviewCandidates[${index}]`
    if (value.kind !== 'version-difference-candidate' && value.kind !== 'version-conflict-candidate') {
      throw new Error(`知识包 ${label}.kind 不受支持。`)
    }
    if (value.requiresReview !== true) throw new Error(`知识包 ${label} 必须标记 requiresReview=true。`)
    const candidateId = asString(value.id, `${label}.id`)
    const leftPath = asString(value.leftPath, `${label}.leftPath`)
    const rightPath = asString(value.rightPath, `${label}.rightPath`)
    asString(value.canonicalDocumentKey, `${label}.canonicalDocumentKey`)
    asReviewStringArray(value.leftVersionClues, `${label}.leftVersionClues`)
    asReviewStringArray(value.rightVersionClues, `${label}.rightVersionClues`)
    asString(value.basis, `${label}.basis`)
    asString(value.reason, `${label}.reason`)
    validatePaths({ id: candidateId, leftPath, rightPath }, label)
  }
}

function parseManifest(value: unknown): KnowledgeManifest {
  if (!value || typeof value !== 'object') throw new Error('知识包 manifest.json 不是 JSON 对象。')
  const manifest = value as KnowledgeManifest
  if (manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2) throw new Error(`知识包版本 ${String(manifest.schemaVersion)} 暂不支持。`)
  if (manifest.schemaVersion === 2) validateV2Audit(manifest)
  return manifest
}

function parseChunk(value: unknown, line: number): KnowledgeChunk {
  if (!value || typeof value !== 'object') throw new Error(`知识包第 ${line} 行不是对象。`)
  const chunk = value as Partial<KnowledgeChunk>
  if (chunk.contentSource != null && chunk.contentSource !== 'ocr') {
    throw new Error(`知识包 chunks.ndjson 第 ${line} 行 contentSource 不受支持。`)
  }
  if (chunk.contentSource !== 'ocr' && chunk.ocr != null) {
    throw new Error(`知识包 chunks.ndjson 第 ${line} 行只有 OCR 文本可以包含 OCR 来源信息。`)
  }
  const parsed: KnowledgeChunk = {
    id: asString(chunk.id, `chunks.ndjson 第 ${line} 行 id`),
    relativePath: asString(chunk.relativePath, `chunks.ndjson 第 ${line} 行 relativePath`),
    name: asString(chunk.name, `chunks.ndjson 第 ${line} 行 name`),
    category: asString(chunk.category, `chunks.ndjson 第 ${line} 行 category`),
    extension: asString(chunk.extension, `chunks.ndjson 第 ${line} 行 extension`),
    sha256: asString(chunk.sha256, `chunks.ndjson 第 ${line} 行 sha256`),
    locator: asString(chunk.locator, `chunks.ndjson 第 ${line} 行 locator`),
    offset: typeof chunk.offset === 'number' ? chunk.offset : undefined,
    text: asString(chunk.text, `chunks.ndjson 第 ${line} 行 text`),
  }
  if (chunk.contentSource === 'ocr') {
    parsed.contentSource = 'ocr'
    parsed.ocr = parseOcrChunkProvenance(chunk.ocr, `chunks.ndjson 第 ${line} 行 ocr`)
  }
  return parsed
}

export function parseKnowledgePackage(
  manifestText: string,
  chunksText: string | string[],
  loadedShardNames?: string[],
): KnowledgeIndex {
  const chunkTexts = Array.isArray(chunksText) ? chunksText : [chunksText]
  assertPackageSize(new Blob([manifestText]).size + chunkTexts.reduce((total, text) => total + new Blob([text]).size, 0))
  const accumulator = createKnowledgeAccumulator(manifestText, loadedShardNames)
  for (const [fileIndex, text] of chunkTexts.entries()) {
    const sourceName = accumulator.loadedShardNames[fileIndex] ?? `chunks-${fileIndex + 1}.ndjson`
    for (const [lineIndex, line] of text.split(/\r?\n/).entries()) accumulator.addLine(line, lineIndex + 1, sourceName)
  }
  return accumulator.finish()
}

/**
 * 从浏览器 File 逐个分片、逐行读取 NDJSON。正文不会同时保留为 File 文本、拼接文本和行数组，
 * 但已验证的切块仍保存在内存中供本地检索使用。
 */
export async function parseKnowledgePackageFiles(
  manifestFile: KnowledgePackageFile,
  chunkFiles: KnowledgePackageFile[],
): Promise<KnowledgeIndex> {
  if (!chunkFiles.length) throw new Error('未选择任何知识包分片文件。')
  assertPackageSize(manifestFile.size + chunkFiles.reduce((total, file) => total + file.size, 0))

  let manifest: KnowledgeManifest
  try {
    manifest = parseManifest(JSON.parse((await manifestFile.text()).replace(/^\uFEFF/, '')))
  } catch (reason) {
    throw new Error(`无法读取知识包 manifest.json：${reason instanceof Error ? reason.message : String(reason)}`)
  }

  const names = chunkFiles.map((file) => file.name)
  const accumulator = createKnowledgeAccumulatorForManifest(manifest, names)
  const filesByName = new Map(chunkFiles.map((file) => [file.name, file]))
  if (filesByName.size !== chunkFiles.length) throw new Error('知识包分片文件名重复，无法确认来源。')
  for (const name of accumulator.loadedShardNames) {
    const file = filesByName.get(name)
    if (!file) throw new Error(`知识包缺少已选择的分片：${name}。`)
    const declared = manifest.chunksFiles?.find((shard) => shard.name === name)
    if (declared && declared.bytes !== file.size) {
      throw new Error(`知识包分片 ${name} 的文件大小与 manifest 不一致。`)
    }
    await readNdjsonLines(file, (line, lineNumber) => accumulator.addLine(line, lineNumber, name))
  }
  return accumulator.finish()
}

function assertPackageSize(totalBytes: number): void {
  if (totalBytes > MAX_PACKAGE_BYTES) {
    throw new Error(`知识包过大，当前浏览器上限为 ${MAX_PACKAGE_BYTES / 1048576} MB；请先生成精选知识包。`)
  }
}

function resolveLoadedShardNames(manifest: KnowledgeManifest, providedNames?: string[]): string[] {
  const requested = providedNames?.length
    ? providedNames
    : (manifest.chunksFile ? [manifest.chunksFile] : [])
  if (new Set(requested).size !== requested.length) throw new Error('知识包分片文件名重复，无法确认来源。')
  if (!manifest.chunksFiles?.length) return requested

  const expected = new Set(manifest.chunksFiles.map((shard) => shard.name))
  const unknown = requested.find((name) => !expected.has(name))
  if (unknown) throw new Error(`知识包分片 ${unknown} 未在 manifest 中登记。`)
  return manifest.chunksFiles.filter((shard) => requested.includes(shard.name)).map((shard) => shard.name)
}

function validateChunkAgainstManifest(
  chunk: KnowledgeChunk,
  manifest: KnowledgeManifest,
  filesByPath: Map<string, KnowledgeManifestFile>,
): void {
  if (manifest.schemaVersion !== 2) return
  const file = filesByPath.get(chunk.relativePath)
  if (!file) throw new Error(`知识包切块 ${chunk.id} 的来源 ${chunk.relativePath} 没有在 manifest.files 中登记。`)
  if (file.sha256 && file.sha256 !== chunk.sha256) {
    throw new Error(`知识包切块 ${chunk.id} 的内容哈希与 manifest.files 不一致。`)
  }
  if (chunk.contentSource === 'ocr') {
    if (!['ocr-extracted', 'partial-ocr'].includes(file.extraction ?? '') || !file.ocr || !chunk.ocr) {
      throw new Error(`知识包切块 ${chunk.id} 的 OCR 来源信息与 manifest.files 不一致。`)
    }
    const sameLanguages = file.ocr.languages.length === chunk.ocr.languages.length
      && file.ocr.languages.every((language, index) => language === chunk.ocr!.languages[index])
    if (file.ocr.engine !== chunk.ocr.engine
      || file.ocr.engineVersion !== chunk.ocr.engineVersion
      || !sameLanguages
      || chunk.ocr.meanConfidence < file.ocr.minimumMeanConfidence) {
      throw new Error(`知识包切块 ${chunk.id} 的 OCR 引擎、语言或置信度与 manifest.files 不一致。`)
    }
    if (chunk.locator !== `第 ${chunk.ocr.page} 页`) {
      throw new Error(`知识包切块 ${chunk.id} 的 OCR 页号与 locator 不一致。`)
    }
  } else if (file.extraction === 'ocr-extracted' || file.extraction === 'partial-ocr') {
    throw new Error(`知识包切块 ${chunk.id} 缺少 OCR 来源信息。`)
  }
}

interface KnowledgeAccumulator {
  loadedShardNames: string[]
  addLine(line: string, lineNumber: number, sourceName: string): void
  finish(): KnowledgeIndex
}

function createKnowledgeAccumulator(manifestText: string, loadedShardNames?: string[]): KnowledgeAccumulator {
  let manifest: KnowledgeManifest
  try {
    manifest = parseManifest(JSON.parse(manifestText.replace(/^\uFEFF/, '')))
  } catch (reason) {
    throw new Error(`无法读取知识包 manifest.json：${reason instanceof Error ? reason.message : String(reason)}`)
  }
  return createKnowledgeAccumulatorForManifest(manifest, loadedShardNames)
}

function createKnowledgeAccumulatorForManifest(manifest: KnowledgeManifest, requestedShardNames?: string[]): KnowledgeAccumulator {
  const loadedShardNames = resolveLoadedShardNames(manifest, requestedShardNames)
  const chunks: KnowledgeChunk[] = []
  const chunkIds = new Set<string>()
  const filesByPath = new Map((manifest.files ?? []).map((file) => [file.relativePath, file]))

  const addLine = (sourceLine: string, lineNumber: number, sourceName: string) => {
    const line = lineNumber === 1 ? sourceLine.replace(/^\uFEFF/, '') : sourceLine
    if (!line.trim()) return
    if (chunks.length >= MAX_CHUNKS) throw new Error(`知识包超过 ${MAX_CHUNKS.toLocaleString()} 个切块，已停止加载。`)
    try {
      const chunk = parseChunk(JSON.parse(line), lineNumber)
      if (chunkIds.has(chunk.id)) throw new Error(`知识包 ${sourceName} 第 ${lineNumber} 行 id 重复：${chunk.id}。`)
      validateChunkAgainstManifest(chunk, manifest, filesByPath)
      chunkIds.add(chunk.id)
      chunks.push(chunk)
    } catch (reason) {
      throw new Error(`无法读取知识包 ${sourceName} 第 ${lineNumber} 行：${reason instanceof Error ? reason.message : String(reason)}`)
    }
  }

  return {
    loadedShardNames,
    addLine,
    finish: () => {
      const hasShards = Array.isArray(manifest.chunksFiles) && manifest.chunksFiles.length > 0
      const expectedLoadedCount = hasShards && loadedShardNames.length
        ? manifest.chunksFiles!.filter((shard) => loadedShardNames.includes(shard.name)).reduce((sum, shard) => sum + shard.chunkCount, 0)
        : manifest.chunkCount
      if (expectedLoadedCount != null && expectedLoadedCount !== chunks.length) {
        throw new Error(`知识包切块数量不一致：manifest 期望 ${expectedLoadedCount}，实际读取 ${chunks.length}。`)
      }
      const totalChunkCount = manifest.chunkCount ?? manifest.chunksFiles?.reduce((sum, shard) => sum + shard.chunkCount, 0) ?? chunks.length
      const complete = chunks.length === totalChunkCount
      if (manifest.schemaVersion === 2) {
        const loadedByPath = new Map<string, number>()
        for (const chunk of chunks) loadedByPath.set(chunk.relativePath, (loadedByPath.get(chunk.relativePath) ?? 0) + 1)
        for (const file of manifest.files ?? []) {
          if (file.chunkCount == null) continue
          const loaded = loadedByPath.get(file.relativePath) ?? 0
          if (loaded > file.chunkCount || (complete && loaded !== file.chunkCount)) {
            throw new Error(`知识包文件 ${file.relativePath} 的切块数量与 manifest.files 不一致。`)
          }
        }
      }
      return {
        manifest,
        chunks,
        loadedAt: Date.now(),
        loadedChunkCount: chunks.length,
        loadedShardNames,
        complete,
      }
    },
  }
}

async function readNdjsonLines(
  file: KnowledgePackageFile,
  onLine: (line: string, lineNumber: number) => void,
): Promise<void> {
  const reader = file.stream().getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffered = ''
  let lineNumber = 0
  const flushLines = () => {
    let breakIndex = buffered.indexOf('\n')
    while (breakIndex >= 0) {
      const raw = buffered.slice(0, breakIndex)
      buffered = buffered.slice(breakIndex + 1)
      lineNumber += 1
      onLine(raw.endsWith('\r') ? raw.slice(0, -1) : raw, lineNumber)
      breakIndex = buffered.indexOf('\n')
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffered += decoder.decode(value, { stream: true })
      flushLines()
    }
    buffered += decoder.decode()
    flushLines()
    if (buffered) onLine(buffered, lineNumber + 1)
  } catch (reason) {
    throw new Error(`无法读取知识包分片 ${file.name}：${reason instanceof Error ? reason.message : String(reason)}`)
  } finally {
    reader.releaseLock()
  }
}

function tokens(value: string): string[] {
  const result = new Set<string>()
  for (const match of value.toLocaleLowerCase().matchAll(/[a-z][a-z0-9_]{1,}/g)) result.add(match[0])
  for (const run of value.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
    for (let index = 0; index < run.length - 1; index += 1) result.add(run.slice(index, index + 2))
  }
  return [...result]
}

/** 轻量混合检索：文件名/目录/正文关键词命中，同时限制同一文件重复占位。 */
export function searchKnowledge(index: KnowledgeIndex | null | undefined, question: string, limit = 6): KnowledgeHit[] {
  if (!index || !question.trim()) return []
  const terms = tokens(question)
  if (!terms.length) return []
  const scored = index.chunks.map((chunk) => {
    const haystack = `${chunk.relativePath} ${chunk.name} ${chunk.category} ${chunk.text}`.toLocaleLowerCase()
    let score = 0
    for (const term of terms) {
      if (haystack.includes(term)) score += chunk.text.toLocaleLowerCase().includes(term) ? 2 : 1
    }
    if (chunk.contentSource === 'ocr' && !chunk.ocr?.reviewed) score *= 0.5
    return { chunk, score }
  }).filter((hit) => hit.score > 0)
  scored.sort((left, right) => right.score - left.score || left.chunk.relativePath.localeCompare(right.chunk.relativePath) || (left.chunk.offset ?? 0) - (right.chunk.offset ?? 0))
  const perFile = new Map<string, number>()
  return scored.filter((hit) => {
    const count = perFile.get(hit.chunk.relativePath) ?? 0
    if (count >= 2) return false
    perFile.set(hit.chunk.relativePath, count + 1)
    return true
  }).slice(0, limit)
}

export function knowledgeCitation(chunk: KnowledgeChunk): string {
  const ocr = chunk.contentSource === 'ocr'
    ? ` · OCR ${chunk.ocr?.reviewed ? '已校对' : '未校对'} · 置信度 ${Math.round((chunk.ocr?.meanConfidence ?? 0) * 100)}%`
    : ''
  return `[资料：${chunk.relativePath} · ${chunk.locator}${ocr}]`
}

function ocrWarnings(hits: KnowledgeHit[]): string {
  const unreviewed = hits.filter(({ chunk }) => chunk.contentSource === 'ocr' && !chunk.ocr?.reviewed)
  if (!unreviewed.length) return ''
  const sources = [...new Set(unreviewed.map(({ chunk }) => `${chunk.relativePath} ${chunk.locator}`))]
  return `【OCR 证据待核对】\n${sources.slice(0, 8).join('\n')}\nOCR 识别文本尚未人工校对，只能作为检索线索；型号、数值、单位、阈值和接线关系必须回看原页确认，不得直接写成资料事实。\n\n`
}

function reviewWarnings(index: KnowledgeIndex, hits: KnowledgeHit[]): string {
  const matchedPaths = new Set(hits.map(({ chunk }) => chunk.relativePath))
  const notes: string[] = []
  for (const candidate of index.manifest.nearDuplicateCandidates ?? []) {
    if (!matchedPaths.has(candidate.leftPath) && !matchedPaths.has(candidate.rightPath)) continue
    notes.push(`近似文本候选：${candidate.leftPath} ↔ ${candidate.rightPath}（抽样重叠约 ${Math.round(candidate.overlapEstimate * 100)}%）`)
  }
  for (const candidate of index.manifest.versionReviewCandidates ?? []) {
    if (!matchedPaths.has(candidate.leftPath) && !matchedPaths.has(candidate.rightPath)) continue
    const kind = candidate.kind === 'version-conflict-candidate' ? '同版内容冲突候选' : '版本差异候选'
    notes.push(`${kind}：${candidate.leftPath} ↔ ${candidate.rightPath}；${candidate.reason}`)
  }
  if (!notes.length) return ''
  return `【资料关系待核实】\n${notes.slice(0, 8).join('\n')}\n这些候选不证明资料等价、版本有效或适用于当前机型；不得自动选择其中任一份作为正确依据，应确认厂家、机型、程序版本、生效日期和现场配置。\n\n`
}

export function knowledgeContext(index: KnowledgeIndex | null | undefined, question: string): string {
  if (!index) return '（未加载本地检修资料知识包；不得把通用经验写成厂家资料事实。）'
  const completeness = index.complete
    ? ''
    : `（本地检修资料只加载了 ${index.loadedChunkCount.toLocaleString()} / ${(index.manifest.chunkCount ?? index.loadedChunkCount).toLocaleString()} 个切块；以下命中不能代表完整资料覆盖，未命中时仍须说明资料未完整加载。）\n`
  const hits = searchKnowledge(index, question)
  if (!hits.length) return `${completeness}（本地检修资料知识包已加载，但没有检索到覆盖当前问题的片段；请明确说明资料未覆盖。）`
  return `${completeness}${ocrWarnings(hits)}${reviewWarnings(index, hits)}${hits.map(({ chunk }) => `${knowledgeCitation(chunk)}\n${chunk.text}`).join('\n\n')}`
}
