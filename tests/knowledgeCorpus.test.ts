import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseKnowledgePackage } from '../src/lib/knowledge'

const root = process.env.KNOWLEDGE_CORPUS_ROOT
  ? process.env.KNOWLEDGE_CORPUS_ROOT
  : join(process.cwd(), 'tmp', 'knowledge-v2-ocr-classified-20260901')
const manifestPath = join(root, 'manifest.json')
const enabled = process.env.KNOWLEDGE_CORPUS === '1' && existsSync(manifestPath)

describe.runIf(enabled)('本地检修资料 schema v2 真实包', () => {
  it('可逐个严格加载所有真实分片，并保持候选关系只用于人工复核', { timeout: 30_000 }, () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      schemaVersion: number
      chunkCount: number
      chunksFiles: Array<{ name: string; chunkCount: number }>
      nearDuplicateCandidateCount: number
      nearDuplicateCandidates: Array<{
        leftPath: string
        rightPath: string
        basis: string
        requiresReview: boolean
      }>
      versionReviewCandidateCount: number
      versionReviewCandidates: Array<{ requiresReview: boolean }>
      nearDuplicateCandidatesTruncated: boolean
      versionReviewCandidatesTruncated: boolean
      extractionCounts: Record<string, number>
      files: Array<{ relativePath: string; extension: string; extraction: string }>
    }
    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.chunkCount).toBeGreaterThan(0)
    expect(manifest.chunksFiles.length).toBeGreaterThan(1)
    expect(manifest.nearDuplicateCandidateCount).toBeGreaterThan(0)
    expect(manifest.versionReviewCandidateCount).toBeGreaterThanOrEqual(0)
    expect(manifest.nearDuplicateCandidatesTruncated).toBe(false)
    expect(manifest.versionReviewCandidatesTruncated).toBe(false)
    expect(manifest.extractionCounts['ocr-required']).toBe(23)
    expect(manifest.extractionCounts['visual-review-required']).toBe(222)
    expect(manifest.extractionCounts['software-image-asset']).toBe(607)
    expect(manifest.files.filter((file) => file.extraction === 'ocr-required').every((file) => file.extension === '.pdf')).toBe(true)
    expect(manifest.files.filter((file) => ['visual-review-required', 'software-image-asset'].includes(file.extraction)).every((file) =>
      ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tif', '.tiff'].includes(file.extension),
    )).toBe(true)
    expect(manifest.nearDuplicateCandidates.every((candidate) => candidate.requiresReview)).toBe(true)
    expect(manifest.versionReviewCandidates.every((candidate) => candidate.requiresReview)).toBe(true)
    expect(manifest.nearDuplicateCandidates.every((candidate) =>
      candidate.basis.includes('不等于同一版本或可互换资料'),
    )).toBe(true)
    expect(manifest.nearDuplicateCandidates.some((candidate) =>
      /(?:\/软件\/|\.(?:cfg|conf|ini|json|properties|xml|xsl))$/i.test(candidate.leftPath)
      || /(?:\/软件\/|\.(?:cfg|conf|ini|json|properties|xml|xsl))$/i.test(candidate.rightPath),
    )).toBe(false)

    for (const shard of manifest.chunksFiles) {
      const index = parseKnowledgePackage(
        readFileSync(manifestPath, 'utf8'),
        readFileSync(join(root, shard.name), 'utf8'),
        [shard.name],
      )
      expect(index.loadedChunkCount).toBe(shard.chunkCount)
      expect(index.complete).toBe(manifest.chunksFiles.length === 1)
      expect(index.loadedShardNames).toEqual([shard.name])
    }
  })
})
