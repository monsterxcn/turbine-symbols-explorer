import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { knowledgeContext, parseKnowledgePackage } from '../src/lib/knowledge'

const root = join(process.cwd(), 'tmp', 'ocr-real-sample', 'knowledge-package')
const manifestPath = join(root, 'manifest.json')
const chunksPath = join(root, 'chunks.ndjson')
const enabled = process.env.OCR_CORPUS === '1' && existsSync(manifestPath) && existsSync(chunksPath)

describe.runIf(enabled)('真实安全链图 OCR 小包', () => {
  it('严格加载来源、页码与未校对状态，并向 AI 注入回看原页警告', () => {
    const index = parseKnowledgePackage(
      readFileSync(manifestPath, 'utf8'),
      readFileSync(chunksPath, 'utf8'),
    )
    expect(index.complete).toBe(true)
    expect(index.chunks).toHaveLength(1)
    expect(index.chunks[0]).toMatchObject({
      locator: '第 1 页',
      contentSource: 'ocr',
      ocr: {
        engine: 'RapidOCR ONNX Runtime', engineVersion: '1.4.4', page: 1, reviewed: false,
      },
    })
    expect(index.chunks[0].text).toContain('210K4')
    expect(index.chunks[0].text).toContain('A1XS4')
    const context = knowledgeContext(index, '安全链 210K4')
    expect(context).toContain('OCR 证据待核对')
    expect(context).toContain('型号、数值、单位、阈值和接线关系必须回看原页确认')
    expect(context).toContain('OCR 未校对')
  })
})
