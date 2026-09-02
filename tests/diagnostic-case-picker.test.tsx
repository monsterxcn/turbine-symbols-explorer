import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DiagnosticCasePicker } from '../src/components/DiagnosticCasePicker'
import type { DiagnosticCaseGroup } from '../src/diagnostics/caseGrouping'

function group(index: number): DiagnosticCaseGroup {
  const time = Date.UTC(2025, 0, 1, 0, index)
  return {
    id: `case-${index}`,
    label: `风机 BZ19 · 2025-01-01 00:${String(index).padStart(2, '0')}`,
    sourceIds: [`source-${index}`],
    relativePaths: [`BZ19/record-${index}.flt`],
    supportingSourceIds: ['definition'],
    supportingRelativePaths: ['BZ19/inu_v2.0.dev'],
    turbine: 'BZ19',
    anchorStartMs: time,
    anchorEndMs: time,
    basis: 'turbine',
    confidence: 'high',
  }
}

describe('大量诊断案例紧凑选择器', () => {
  it('超过 30 个案例时不创建案例按钮，并保留可筛选选择器和当前序号', () => {
    const groups = Array.from({ length: 60 }, (_, index) => group(index))
    const html = renderToStaticMarkup(<DiagnosticCasePicker groups={groups} activeCase={groups[45]} onChange={() => undefined} />)

    expect(html).toContain('type="search"')
    expect(html).toContain('aria-label="选择诊断案例"')
    expect((html.match(/<option/g) ?? [])).toHaveLength(60)
    expect(html).not.toContain('<button')
    expect(html).toContain('第 46 / 60 个')
    expect(html).toContain('筛选不会删除底层案例')
  })

  it('30 个以内仍使用逐案例按钮', () => {
    const groups = Array.from({ length: 3 }, (_, index) => group(index))
    const html = renderToStaticMarkup(<DiagnosticCasePicker groups={groups} activeCase={groups[0]} onChange={() => undefined} />)

    expect((html.match(/<button/g) ?? [])).toHaveLength(3)
    expect(html).not.toContain('<select')
  })
})
