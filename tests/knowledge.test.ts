import { describe, expect, it } from 'vitest'
import {
  knowledgeCitation,
  knowledgeContext,
  parseKnowledgePackage,
  parseKnowledgePackageFiles,
  searchKnowledge,
} from '../src/lib/knowledge'

const manifest = JSON.stringify({
  schemaVersion: 1,
  sourceRootLabel: '检修资料',
  chunkCount: 2,
  chunksFile: 'chunks.ndjson',
})

const chunks = [
  {
    id: 'a', relativePath: '变桨/变桨维护.pdf', name: '变桨维护.pdf', category: '变桨', extension: '.pdf',
    sha256: 'a'.repeat(64), locator: '第 4 页', text: '变桨电机电流异常时，先核对三支桨叶角度与驱动器使能。',
  },
  {
    id: 'b', relativePath: '主控/报警说明.docx', name: '报警说明.docx', category: '主控', extension: '.docx',
    sha256: 'b'.repeat(64), locator: '段落 8', text: '安全链报警复位前必须确认现场人员和设备状态。',
  },
].map((value) => JSON.stringify(value)).join('\n')

function packageFile(name: string, contents: string, rejectText = false) {
  const blob = new Blob([contents])
  return {
    name,
    size: blob.size,
    text: async () => {
      if (rejectText) throw new Error(`${name} 不应作为完整文本读取`)
      return contents
    },
    stream: () => blob.stream(),
  }
}

describe('本地检修资料知识包', () => {
  it('validates package schema and preserves source citations', () => {
    const index = parseKnowledgePackage(manifest, chunks)
    const hits = searchKnowledge(index, '变桨电流')
    expect(hits).toHaveLength(1)
    expect(knowledgeCitation(hits[0].chunk)).toBe('[资料：变桨/变桨维护.pdf · 第 4 页]')
    expect(knowledgeContext(index, '变桨电流')).toContain('第 4 页')
  })

  it('uses path and Chinese bigrams for hybrid retrieval and reports uncovered questions', () => {
    const index = parseKnowledgePackage(manifest, chunks)
    expect(searchKnowledge(index, '安全链复位')[0].chunk.relativePath).toBe('主控/报警说明.docx')
    expect(knowledgeContext(index, '齿轮箱润滑油泵')).toContain('没有检索到覆盖')
    expect(knowledgeContext(null, '安全链')).toContain('未加载')
  })

  it('rejects inconsistent chunk counts and missing citation fields', () => {
    expect(() => parseKnowledgePackage(JSON.stringify({ schemaVersion: 1, chunkCount: 3 }), chunks)).toThrow(/数量不一致/)
    expect(() => parseKnowledgePackage(manifest, JSON.stringify({ id: 'bad' }))).toThrow(/relativePath/)
  })

  it('supports loading selected shards without calling them a complete package', () => {
    const shardedManifest = JSON.stringify({
      schemaVersion: 1,
      chunkCount: 2,
      chunksFiles: [
        { name: 'chunks-0001.ndjson', bytes: chunks.length, chunkCount: 1 },
        { name: 'chunks-0002.ndjson', bytes: chunks.length, chunkCount: 1 },
      ],
    })
    const first = parseKnowledgePackage(shardedManifest, chunks.split('\n')[0], ['chunks-0001.ndjson'])
    expect(first.loadedChunkCount).toBe(1)
    expect(first.loadedShardNames).toEqual(['chunks-0001.ndjson'])
    expect(first.complete).toBe(false)
    expect(() => parseKnowledgePackage(shardedManifest, chunks, ['chunks-0001.ndjson'])).toThrow(/期望 1/)
    const complete = parseKnowledgePackage(shardedManifest, chunks.split('\n'), ['chunks-0001.ndjson', 'chunks-0002.ndjson'])
    expect(complete.complete).toBe(true)
    expect(knowledgeContext(first, '变桨电流')).toContain('不能代表完整资料覆盖')
  })

  it('streams selected shards without reading every chunk file into a duplicate string', async () => {
    const shardedManifest = JSON.stringify({
      schemaVersion: 1,
      chunkCount: 2,
      chunksFiles: [
        { name: 'chunks-0001.ndjson', bytes: new Blob([chunks.split('\n')[0]]).size, chunkCount: 1 },
        { name: 'chunks-0002.ndjson', bytes: new Blob([chunks.split('\n')[1]]).size, chunkCount: 1 },
      ],
    })
    const index = await parseKnowledgePackageFiles(
      packageFile('manifest.json', shardedManifest),
      [
        packageFile('chunks-0002.ndjson', chunks.split('\n')[1], true),
        packageFile('chunks-0001.ndjson', chunks.split('\n')[0], true),
      ],
    )
    expect(index.complete).toBe(true)
    expect(index.loadedShardNames).toEqual(['chunks-0001.ndjson', 'chunks-0002.ndjson'])
    expect(index.chunks.map((chunk) => chunk.id)).toEqual(['a', 'b'])
  })

  it('rejects selected stream shards whose declared byte size or name is not trusted by the manifest', async () => {
    const shardedManifest = JSON.stringify({
      schemaVersion: 1,
      chunkCount: 1,
      chunksFiles: [{ name: 'chunks-0001.ndjson', bytes: 1, chunkCount: 1 }],
    })
    await expect(parseKnowledgePackageFiles(
      packageFile('manifest.json', shardedManifest),
      [packageFile('chunks-0001.ndjson', chunks.split('\n')[0])],
    )).rejects.toThrow(/文件大小与 manifest 不一致/)
    await expect(parseKnowledgePackageFiles(
      packageFile('manifest.json', shardedManifest),
      [packageFile('chunks-0002.ndjson', chunks.split('\n')[0])],
    )).rejects.toThrow(/未在 manifest 中登记/)
  })

  it('rejects duplicate chunk IDs', () => {
    const duplicate = `${chunks}\n${chunks.split('\n')[0]}`
    expect(() => parseKnowledgePackage(JSON.stringify({ schemaVersion: 1 }), duplicate)).toThrow(/id 重复/)
  })

  it('preserves schema v2 review candidates without presenting them as document facts', () => {
    const auditedManifest = JSON.stringify({
      schemaVersion: 2,
      chunkCount: 2,
      chunksFile: 'chunks.ndjson',
      files: [
        { relativePath: '变桨/变桨维护.pdf', name: '变桨维护.pdf', extension: '.pdf', sha256: 'a'.repeat(64) },
        { relativePath: '主控/报警说明.docx', name: '报警说明.docx', extension: '.docx', sha256: 'b'.repeat(64) },
      ],
      nearDuplicateCandidates: [{
        id: 'near-1', leftPath: '变桨/变桨维护.pdf', rightPath: '主控/报警说明.docx',
        overlapEstimate: 0.91, basis: '抽样指纹', requiresReview: true,
      }],
      versionReviewCandidates: [{
        id: 'version-1', kind: 'version-difference-candidate', canonicalDocumentKey: '维护说明',
        leftPath: '变桨/变桨维护.pdf', rightPath: '主控/报警说明.docx',
        leftVersionClues: ['V1.0'], rightVersionClues: ['V2.0'], basis: '文件名线索',
        reason: '需要人工确认。', requiresReview: true,
      }],
    })
    const index = parseKnowledgePackage(auditedManifest, chunks)
    expect(index.manifest.nearDuplicateCandidates).toHaveLength(1)
    expect(index.manifest.versionReviewCandidates?.[0]).toMatchObject({ requiresReview: true, kind: 'version-difference-candidate' })
  })

  it('rejects unsafe schema v2 relations and chunks that do not cite a manifest file', () => {
    const base = {
      schemaVersion: 2,
      chunkCount: 2,
      chunksFile: 'chunks.ndjson',
      files: [
        { relativePath: '变桨/变桨维护.pdf', name: '变桨维护.pdf', extension: '.pdf', sha256: 'a'.repeat(64) },
        { relativePath: '主控/报警说明.docx', name: '报警说明.docx', extension: '.docx', sha256: 'b'.repeat(64) },
      ],
    }
    expect(() => parseKnowledgePackage(JSON.stringify({
      ...base,
      nearDuplicateCandidates: [{ id: 'near-1', leftPath: '变桨/变桨维护.pdf', rightPath: '主控/报警说明.docx', overlapEstimate: 1.01, basis: 'x', requiresReview: true }],
    }), chunks)).toThrow(/重叠估计/)
    expect(() => parseKnowledgePackage(JSON.stringify({
      ...base,
      nearDuplicateCandidates: [{ id: 'near-1', leftPath: '不存在.pdf', rightPath: '主控/报警说明.docx', overlapEstimate: 0.91, basis: 'x', requiresReview: true }],
    }), chunks)).toThrow(/引用不存在的文件/)
    expect(() => parseKnowledgePackage(JSON.stringify({
      ...base,
      files: [{ relativePath: '主控/报警说明.docx', name: '报警说明.docx', extension: '.docx', sha256: 'b'.repeat(64) }],
    }), chunks)).toThrow(/没有在 manifest.files/)
  })

  it('preserves OCR provenance and warns AI not to treat unreviewed recognition as a fact', () => {
    const ocrManifest = JSON.stringify({
      schemaVersion: 2,
      chunkCount: 1,
      chunksFile: 'chunks.ndjson',
      ocrImport: {
        schemaVersion: 1, sourceFile: 'maintenance-ocr.json', sidecarSha256: 'd'.repeat(64), engine: 'LocalOCR', engineVersion: '1.0',
        languages: ['zh-Hans'], documentCount: 1, pageCount: 1,
      },
      files: [{
        relativePath: '电气/保护定值单.jpg', name: '保护定值单.jpg', category: '电气', extension: '.jpg',
        sha256: 'c'.repeat(64), extraction: 'ocr-extracted', chunkCount: 1,
        ocr: {
          engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'], importedPages: 1,
          sourcePages: 1, reviewedPages: 0, complete: true, minimumMeanConfidence: 0.82,
        },
      }],
    })
    const ocrChunk = JSON.stringify({
      id: 'ocr-1', relativePath: '电气/保护定值单.jpg', name: '保护定值单.jpg', category: '电气',
      extension: '.jpg', sha256: 'c'.repeat(64), locator: '第 1 页', text: '保护定值 10.5 A',
      contentSource: 'ocr', ocr: {
        engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'], page: 1, meanConfidence: 0.82, reviewed: false,
      },
    })
    const index = parseKnowledgePackage(ocrManifest, ocrChunk)
    expect(knowledgeCitation(index.chunks[0])).toContain('OCR 未校对')
    const context = knowledgeContext(index, '保护定值')
    expect(context).toContain('OCR 识别文本尚未人工校对')
    expect(context).toContain('型号、数值、单位、阈值和接线关系')

    const missingProvenance = JSON.stringify({
      ...JSON.parse(ocrChunk), ocr: undefined,
    })
    expect(() => parseKnowledgePackage(ocrManifest, missingProvenance)).toThrow(/OCR 来源信息/)
    const wrongPage = JSON.stringify({
      ...JSON.parse(ocrChunk), locator: '第 2 页',
    })
    expect(() => parseKnowledgePackage(ocrManifest, wrongPage)).toThrow(/页号与 locator/)
  })
})
