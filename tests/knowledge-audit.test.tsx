import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { KnowledgeAudit } from '../src/components/KnowledgeAudit'
import { knowledgeContext, parseKnowledgePackage } from '../src/lib/knowledge'

const manifest = {
  schemaVersion: 2,
  chunkCount: 1,
  chunksFile: 'chunks.ndjson',
  filesScanned: 3,
  extractionCounts: {
    'text-extracted': 2,
    'ocr-required': 3,
    'visual-review-required': 4,
    'software-image-asset': 5,
    'ocr-extracted': 1,
    'partial-ocr': 1,
  },
  ocrImport: {
    schemaVersion: 1, sourceFile: 'maintenance-ocr.json', sidecarSha256: 'd'.repeat(64), engine: 'LocalOCR', engineVersion: '1.0',
    languages: ['zh-Hans'], documentCount: 1, pageCount: 2,
  },
  files: [
    { relativePath: '变桨/维护 V1.0.txt', name: '维护 V1.0.txt', extension: '.txt', sha256: 'a'.repeat(64) },
    { relativePath: '变桨/维护 V2.0.txt', name: '维护 V2.0.txt', extension: '.txt', sha256: 'b'.repeat(64) },
    {
      relativePath: '变桨/扫描说明.pdf', name: '扫描说明.pdf', extension: '.pdf', sha256: 'c'.repeat(64),
      extraction: 'ocr-extracted', chunkCount: 0,
      ocr: {
        engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans'],
        sourcePages: 2, importedPages: 2, reviewedPages: 1, complete: true, minimumMeanConfidence: 0.8,
      },
    },
  ],
  nearDuplicateCandidateCount: 1,
  nearDuplicateCandidates: [{
    id: 'near-1', leftPath: '变桨/维护 V1.0.txt', rightPath: '变桨/维护 V2.0.txt',
    overlapEstimate: 0.91, basis: '本地抽样指纹', requiresReview: true,
  }],
  versionReviewCandidateCount: 1,
  versionReviewCandidates: [{
    id: 'version-1', kind: 'version-difference-candidate', canonicalDocumentKey: '维护',
    leftPath: '变桨/维护 V1.0.txt', rightPath: '变桨/维护 V2.0.txt',
    leftVersionClues: ['V1.0'], rightVersionClues: ['V2.0'], basis: '文件名线索',
    reason: '版本线索不同。', requiresReview: true,
  }],
} as const

describe('知识包关系审计', () => {
  it('renders candidate relationships as manual review work, not resolved versions', () => {
    const html = renderToStaticMarkup(<KnowledgeAudit manifest={manifest} />)
    expect(html).toContain('近似文本 1 对')
    expect(html).toContain('版本差异 1 对')
    expect(html).toContain('不代表资料等价、版本有效或适用于当前机型')
    expect(html).toContain('维护 V1.0.txt')
    expect(html).toContain('扫描 PDF 待 OCR 3 个')
    expect(html).toContain('图片待视觉审阅 4 个')
    expect(html).toContain('软件图片资产 5 个')
    expect(html).toContain('OCR 已导入 1 个完整文件、1 个部分文件/2 页')
    expect(html).toContain('人工校对 1 页')
  })

  it('adds a relation warning next to retrieved citations without changing the citation', () => {
    const relationManifest = {
      ...manifest,
      extractionCounts: { 'text-extracted': 2 },
      ocrImport: undefined,
      files: manifest.files.slice(0, 2),
    }
    const index = parseKnowledgePackage(JSON.stringify(relationManifest), JSON.stringify({
      id: 'chunk-1', relativePath: '变桨/维护 V1.0.txt', name: '维护 V1.0.txt', category: '变桨',
      extension: '.txt', sha256: 'a'.repeat(64), locator: '文本', text: '变桨维护时核对驱动器使能。',
    }))
    const context = knowledgeContext(index, '变桨驱动器')
    expect(context).toContain('资料关系待核实')
    expect(context).toContain('不得自动选择')
    expect(context).toContain('[资料：变桨/维护 V1.0.txt · 文本]')
  })
})
