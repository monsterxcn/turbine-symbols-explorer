import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const python = 'C:\\Users\\Monstx\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe'
const generator = join(process.cwd(), 'scripts', 'generate-ocr-sidecar.py')
const indexer = join(process.cwd(), 'scripts', 'build-knowledge-index.py')
const enabled = existsSync(python) && existsSync(generator) && existsSync(indexer)
let temporaryRoot = ''

describe.runIf(enabled)('本地 OCR 旁车生成器', () => {
  beforeAll(() => { temporaryRoot = mkdtempSync(join(tmpdir(), 'turbine-ocr-sidecar-')) })
  afterAll(() => { if (temporaryRoot) rmSync(temporaryRoot, { recursive: true, force: true }) })

  it('用本地引擎生成未校对页，并可被知识索引器严格导入', () => {
    const source = join(temporaryRoot, 'source')
    const runtime = join(temporaryRoot, 'runtime')
    const output = join(temporaryRoot, 'ocr.json')
    const packageOutput = join(temporaryRoot, 'package')
    mkdirSync(source)
    mkdirSync(runtime)
    const image = Buffer.from('fake-image-bytes')
    writeFileSync(join(source, '保护定值单.jpg'), image)
    writeFileSync(join(runtime, 'rapidocr_onnxruntime.py'), `
__version__ = 'test-1.0'
class RapidOCR:
    def __call__(self, path):
        return [
            [[[0, 0], [10, 0], [10, 10], [0, 10]], '保护定值', 0.90],
            [[[20, 0], [30, 0], [30, 10], [20, 10]], '10.5 A', 0.80],
        ], [0.01, 0.01, 0.01]
`, 'utf8')

    const generated = spawnSync(python, [generator, source, output, '--runtime', runtime, '--input', '保护定值单.jpg'], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(generated.status, generated.stderr).toBe(0)
    const sidecar = JSON.parse(readFileSync(output, 'utf8')) as {
      engine: { name: string; version: string; languages: string[] }
      documents: Array<{ relativePath: string; sha256: string; pages: Array<{ page: number; text: string; meanConfidence: number; reviewed: boolean }> }>
    }
    expect(sidecar.engine).toMatchObject({ name: 'RapidOCR ONNX Runtime', version: 'test-1.0', languages: ['zh-Hans', 'en'] })
    expect(sidecar.documents[0]).toMatchObject({
      relativePath: '保护定值单.jpg',
      sha256: createHash('sha256').update(image).digest('hex'),
      pages: [{ page: 1, text: '保护定值\n10.5 A', meanConfidence: 0.85, reviewed: false }],
    })

    const indexed = spawnSync(python, [indexer, source, packageOutput, '--ocr-sidecar', output], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(indexed.status, indexed.stderr).toBe(0)
    const manifest = JSON.parse(readFileSync(join(packageOutput, 'manifest.json'), 'utf8')) as {
      ocrImport: { sidecarSha256: string; documentCount: number; pageCount: number }
      files: Array<{ extraction: string; ocr: { sourcePages: number; importedPages: number; complete: boolean } }>
    }
    expect(manifest.ocrImport).toMatchObject({
      sidecarSha256: createHash('sha256').update(readFileSync(output)).digest('hex'), documentCount: 1, pageCount: 1,
    })
    expect(manifest.files[0]).toMatchObject({
      extraction: 'ocr-extracted', ocr: { sourcePages: 1, importedPages: 1, complete: true },
    })
  })

  it('拒绝路径越界和无效页范围', () => {
    const source = join(temporaryRoot, 'source')
    const runtime = join(temporaryRoot, 'runtime')
    const output = join(temporaryRoot, 'bad.json')
    const escaped = spawnSync(python, [generator, source, output, '--runtime', runtime, '--input', '../outside.jpg'], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(escaped.status).not.toBe(0)
    expect(escaped.stderr).toContain('../outside.jpg')
    expect(existsSync(output)).toBe(false)

    const pdf = join(source, 'two-pages.pdf')
    const createdPdf = spawnSync(python, ['-c', [
      'from pypdf import PdfWriter',
      `writer=PdfWriter(); writer.add_blank_page(width=100,height=100); writer.add_blank_page(width=100,height=100)`,
      `writer.write(r'${pdf.replaceAll('\\', '\\\\')}')`,
    ].join(';')], { encoding: 'utf8', timeout: 30_000 })
    expect(createdPdf.status, createdPdf.stderr).toBe(0)
    const invalidPages = spawnSync(python, [
      generator, source, output, '--runtime', runtime, '--input', 'two-pages.pdf', '--pages', '3',
    ], { encoding: 'utf8', timeout: 30_000 })
    expect(invalidPages.status).not.toBe(0)
    expect(invalidPages.stderr).toContain('1..2')
    expect(existsSync(output)).toBe(false)
  })
})
