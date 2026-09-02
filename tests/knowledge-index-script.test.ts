import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const python = 'C:\\Users\\Monstx\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe'
const script = join(process.cwd(), 'scripts', 'build-knowledge-index.py')
const enabled = existsSync(python) && existsSync(script)
let temporaryRoot = ''

describe.runIf(enabled)('本地检修资料索引生成器', () => {
  beforeAll(() => {
    temporaryRoot = mkdtempSync(join(tmpdir(), 'turbine-knowledge-index-'))
  })

  afterAll(() => {
    if (temporaryRoot) rmSync(temporaryRoot, { recursive: true, force: true })
  })

  it('精确重复文件保留重复审计，但切块 ID 仍全局唯一', () => {
    const source = join(temporaryRoot, 'source')
    const output = join(temporaryRoot, 'output')
    mkdirSync(source)
    const contents = '变桨系统测试资料。'.repeat(120)
    writeFileSync(join(source, 'first.txt'), contents, 'utf8')
    writeFileSync(join(source, 'second.txt'), contents, 'utf8')
    writeFileSync(join(source, 'bom-only.xml'), Buffer.from([0xef, 0xbb, 0xbf]))

    const result = spawnSync(python, [script, source, output, '--chunk-size', '256', '--overlap', '32'], {
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as {
      duplicateGroups: number
      duplicateFiles: number
      files: Array<{ relativePath: string; extraction: string; chunkCount: number }>
    }
    const chunks = readFileSync(join(output, 'chunks.ndjson'), 'utf8').trim().split(/\r?\n/).map((line) =>
      JSON.parse(line) as { id: string; relativePath: string },
    )
    expect(manifest).toMatchObject({ duplicateGroups: 1, duplicateFiles: 2 })
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length)
    expect(new Set(chunks.map((chunk) => chunk.relativePath))).toEqual(new Set(['first.txt', 'second.txt']))
    expect(manifest.files.find((file) => file.relativePath === 'bom-only.xml')).toMatchObject({
      extraction: 'empty-or-unreadable',
      chunkCount: 0,
    })
  })

  it('只把近似文本和版本线索标为待核对候选，绝不自动合并资料', () => {
    const source = join(temporaryRoot, 'relation-source')
    const output = join(temporaryRoot, 'relation-output')
    mkdirSync(source)
    const common = [
      '变桨维护程序。检查前必须确认机组停机、液压卸压并执行现场安全隔离。',
      '检查三支桨叶角度、电机电流和驱动器使能状态，记录时间、测量值和程序版本。',
      '发现异常时停止继续操作，保留报警记录并按检修规程逐项复核。',
    ].join('\n').repeat(28)
    writeFileSync(join(source, '变桨维护程序 V1.0.txt'), `${common}\n额定检查间隔为 40 小时。`, 'utf8')
    writeFileSync(join(source, '变桨维护程序 V2.0.txt'), `${common}\n额定检查间隔为 48 小时。`, 'utf8')
    writeFileSync(join(source, '变桨维护程序 副本 V1.0.txt'), `${common}\n额定检查间隔为 41 小时。`, 'utf8')

    const result = spawnSync(python, [script, source, output, '--chunk-size', '256', '--overlap', '32'], {
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as {
      schemaVersion: number
      nearDuplicateCandidates: Array<{ leftPath: string; rightPath: string; overlapEstimate: number; requiresReview: boolean }>
      versionReviewCandidates: Array<{ kind: string; leftPath: string; rightPath: string; requiresReview: boolean }>
    }
    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.nearDuplicateCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        leftPath: '变桨维护程序 V1.0.txt',
        rightPath: '变桨维护程序 V2.0.txt',
        overlapEstimate: expect.any(Number),
        requiresReview: true,
      }),
    ]))
    expect(manifest.nearDuplicateCandidates.every((candidate) => candidate.overlapEstimate >= 0.86)).toBe(true)
    expect(manifest.versionReviewCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'version-difference-candidate',
        leftPath: '变桨维护程序 V1.0.txt',
        rightPath: '变桨维护程序 V2.0.txt',
        requiresReview: true,
      }),
      expect.objectContaining({
        kind: 'version-conflict-candidate',
        leftPath: '变桨维护程序 V1.0.txt',
        rightPath: '变桨维护程序 副本 V1.0.txt',
        requiresReview: true,
      }),
    ]))
  })

  it('不会把源码、软件元数据、公共模板或正文多版本提及误报为资料关系', () => {
    const source = join(temporaryRoot, 'relation-boundary-source')
    const output = join(temporaryRoot, 'relation-boundary-output')
    mkdirSync(source)
    const sourceText = ('// generated header version 1.0, version 2.0\n' + 'int shared_template_value = 1;\n').repeat(200)
    writeFileSync(join(source, 'template-a.h'), sourceText, 'utf8')
    writeFileSync(join(source, 'template-b.h'), sourceText.replace('= 1;', '= 2;'), 'utf8')
    const featureXml = (`<feature><description>Bachmann SolutionCenter feature package metadata</description>`
      + `<plugin id="shared.plugin" version="1.0.0"/></feature>\n`).repeat(40)
    writeFileSync(join(source, 'feature.xml'), featureXml, 'utf8')
    writeFileSync(join(source, 'another-feature.xml'), featureXml.replace('shared.plugin', 'another.plugin'), 'utf8')
    const faultTreeTemplate = [
      '故障树 | 可能原因 | 检查方法 | 处理措施 | 安全注意事项',
      '检查前执行停机、断电、验电、机械锁定并记录测量结果。',
      '按程序逻辑和电气图纸逐项核对，无法确认时停止操作。',
    ].join('\n').repeat(45)
    writeFileSync(join(source, '叶轮临界转速故障.txt'), `${faultTreeTemplate}\n检查叶轮转速测量通道 1 次。`, 'utf8')
    writeFileSync(join(source, '变桨强制手动模式.txt'), `${faultTreeTemplate}\n检查变桨手动模式选择信号。`, 'utf8')
    writeFileSync(join(source, '叶轮临界转速故障（已审核）.txt'), `${faultTreeTemplate}\n检查叶轮转速测量通道 2 次。`, 'utf8')
    const manual = ('维护说明正文提到历史版本 V1.0 和当前版本 V2.0，需以现场程序版本核对。\n' + '确认安全隔离后再执行检查。\n').repeat(40)
    writeFileSync(join(source, '安全检查说明.txt'), manual, 'utf8')
    writeFileSync(join(source, '安全检查说明 副本.txt'), manual.replace('当前版本 V2.0', '当前版本 V2.1'), 'utf8')

    const result = spawnSync(python, [script, source, output, '--chunk-size', '256', '--overlap', '32'], {
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as {
      nearDuplicateCandidates: Array<{ leftPath: string; rightPath: string }>
      versionReviewCandidates: Array<{ leftPath: string; rightPath: string }>
    }
    expect(manifest.nearDuplicateCandidates.some((candidate) => candidate.leftPath.includes('.h') || candidate.rightPath.includes('.h'))).toBe(false)
    expect(manifest.nearDuplicateCandidates.some((candidate) => candidate.leftPath.includes('feature.xml') || candidate.rightPath.includes('feature.xml'))).toBe(false)
    expect(manifest.nearDuplicateCandidates).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ leftPath: '叶轮临界转速故障.txt', rightPath: '变桨强制手动模式.txt' }),
    ]))
    expect(manifest.nearDuplicateCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        leftPath: '叶轮临界转速故障.txt',
        rightPath: '叶轮临界转速故障（已审核）.txt',
        requiresReview: true,
      }),
    ]))
    expect(manifest.versionReviewCandidates.some((candidate) => candidate.leftPath.includes('安全检查') || candidate.rightPath.includes('安全检查'))).toBe(false)
  })

  it('区分待视觉审阅图片，并严格导入带源哈希、页码和置信度的 OCR 旁车', () => {
    const source = join(temporaryRoot, 'ocr-source')
    const output = join(temporaryRoot, 'ocr-output')
    mkdirSync(source)
    const image = Buffer.from('local-image-placeholder')
    writeFileSync(join(source, '保护定值单.jpg'), image)
    const digest = createHash('sha256').update(image).digest('hex')
    const sidecar = join(temporaryRoot, 'ocr-sidecar.json')
    writeFileSync(sidecar, JSON.stringify({
      schemaVersion: 1,
      engine: { name: 'LocalOCR', version: '1.0', languages: ['zh-Hans', 'en'] },
      documents: [{
        relativePath: '保护定值单.jpg',
        sha256: digest,
        pages: [{ page: 1, text: '保护定值识别结果 10.5 A，必须核对原图。', meanConfidence: 0.82, reviewed: false }],
      }],
    }), 'utf8')

    const withoutOcr = spawnSync(python, [script, source, output, '--chunk-size', '256', '--overlap', '32'], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(withoutOcr.status, withoutOcr.stderr).toBe(0)
    let manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as {
      extractionCounts: Record<string, number>
      files: Array<{ relativePath: string; extraction: string; chunkCount: number }>
    }
    expect(manifest.extractionCounts['ocr-required'] ?? 0).toBe(0)
    expect(manifest.files[0]).toMatchObject({
      relativePath: '保护定值单.jpg', extraction: 'visual-review-required', chunkCount: 0,
    })

    const withOcr = spawnSync(python, [script, source, output, '--ocr-sidecar', sidecar, '--chunk-size', '256', '--overlap', '32'], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(withOcr.status, withOcr.stderr).toBe(0)
    manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as typeof manifest
    expect(manifest.files[0]).toMatchObject({
      relativePath: '保护定值单.jpg', extraction: 'ocr-extracted', chunkCount: 1,
      ocr: {
        engine: 'LocalOCR', engineVersion: '1.0', languages: ['zh-Hans', 'en'],
        sourcePages: 1, importedPages: 1, reviewedPages: 0, complete: true, minimumMeanConfidence: 0.82,
      },
    })
    const chunk = JSON.parse(readFileSync(join(output, 'chunks.ndjson'), 'utf8')) as {
      locator: string
      contentSource: string
      ocr: { engine: string; page: number; meanConfidence: number; reviewed: boolean }
    }
    expect(chunk).toMatchObject({
      locator: '第 1 页', contentSource: 'ocr',
      ocr: { engine: 'LocalOCR', page: 1, meanConfidence: 0.82, reviewed: false },
    })

    const badSidecar = join(temporaryRoot, 'bad-ocr-sidecar.json')
    writeFileSync(badSidecar, JSON.stringify({
      schemaVersion: 1,
      engine: { name: 'LocalOCR', version: '1.0', languages: ['zh-Hans'] },
      documents: [{
        relativePath: '保护定值单.jpg', sha256: '0'.repeat(64),
        pages: [{ page: 1, text: '错误来源', meanConfidence: 0.9, reviewed: false }],
      }],
    }), 'utf8')
    const rejected = spawnSync(python, [script, source, output, '--ocr-sidecar', badSidecar], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(rejected.status).not.toBe(0)
    expect(rejected.stderr).toContain('SHA-256')

    const limited = spawnSync(python, [script, source, output, '--ocr-sidecar', sidecar, '--max-files', '1'], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(limited.status).not.toBe(0)
    expect(limited.stderr).toContain('--max-files')
  })

  it('只导入多页 PDF 的部分页面时保留完整页数并标记 partial-ocr', () => {
    const source = join(temporaryRoot, 'partial-ocr-source')
    const output = join(temporaryRoot, 'partial-ocr-output')
    mkdirSync(source)
    const pdf = join(source, '两页扫描说明.pdf')
    const createdPdf = spawnSync(python, ['-c', [
      'from pypdf import PdfWriter',
      'writer=PdfWriter()',
      'writer.add_blank_page(width=100,height=100)',
      'writer.add_blank_page(width=100,height=100)',
      `writer.write(r'${pdf.replaceAll('\\', '\\\\')}')`,
    ].join(';')], { encoding: 'utf8', timeout: 30_000 })
    expect(createdPdf.status, createdPdf.stderr).toBe(0)

    const sidecar = join(temporaryRoot, 'partial-ocr-sidecar.json')
    writeFileSync(sidecar, JSON.stringify({
      schemaVersion: 1,
      engine: { name: 'LocalOCR', version: '1.0', languages: ['zh-Hans', 'en'] },
      documents: [{
        relativePath: '两页扫描说明.pdf',
        sha256: createHash('sha256').update(readFileSync(pdf)).digest('hex'),
        pages: [{ page: 1, text: '第一页识别结果，第二页尚未导入。', meanConfidence: 0.88, reviewed: false }],
      }],
    }), 'utf8')

    const result = spawnSync(python, [script, source, output, '--ocr-sidecar', sidecar], {
      encoding: 'utf8', timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) as {
      extractionCounts: Record<string, number>
      ocrImport: { documentCount: number; pageCount: number }
      files: Array<{
        extraction: string
        chunkCount: number
        ocr: { sourcePages: number; importedPages: number; reviewedPages: number; complete: boolean }
      }>
    }
    expect(manifest.extractionCounts).toMatchObject({ 'partial-ocr': 1 })
    expect(manifest.ocrImport).toMatchObject({ documentCount: 1, pageCount: 1 })
    expect(manifest.files[0]).toMatchObject({
      extraction: 'partial-ocr', chunkCount: 1,
      ocr: { sourcePages: 2, importedPages: 1, reviewedPages: 0, complete: false },
    })
    expect(JSON.parse(readFileSync(join(output, 'chunks.ndjson'), 'utf8'))).toMatchObject({
      locator: '第 1 页', contentSource: 'ocr',
      ocr: { page: 1, reviewed: false },
    })
  })
})
