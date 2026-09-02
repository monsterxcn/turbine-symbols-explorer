import { describe, expect, it } from 'vitest'
import { selectBachmannSymbolsByPath } from '../src/diagnostics/bachmannSymbolsSelection'
import type { DiagnosticSourceKind } from '../src/diagnostics/types'

const file = (relativePath: string, kind: DiagnosticSourceKind) => ({ relativePath, kind })

describe('巴赫曼多案例 symbols 选择', () => {
  it('多案例同时导入时按同一相对目录分别选择 symbols', () => {
    const selection = selectBachmannSymbolsByPath([
      file('case-a/symbols.xml', 'bachmann-symbols'),
      file('case-a/Alarm_a.bin', 'bachmann-alarm'),
      file('case-b/symbols.xml', 'bachmann-symbols'),
      file('case-b/State_b.bin', 'bachmann-state'),
    ])
    expect(selection.get('case-a/Alarm_a.bin')).toEqual({ symbolsPath: 'case-a/symbols.xml' })
    expect(selection.get('case-b/State_b.bin')).toEqual({ symbolsPath: 'case-b/symbols.xml' })
  })

  it('只有一份 symbols 时可供同一次手动多选的日志使用', () => {
    const selection = selectBachmannSymbolsByPath([
      file('symbols.xml', 'bachmann-symbols'),
      file('Alarm_a.bin', 'bachmann-alarm'),
      file('nested/State_b.bin', 'bachmann-state'),
    ])
    expect(selection.get('Alarm_a.bin')?.symbolsPath).toBe('symbols.xml')
    expect(selection.get('nested/State_b.bin')?.symbolsPath).toBe('symbols.xml')
  })

  it('多个候选但目录不唯一时只拒绝相应日志，不按导入顺序猜测', () => {
    const selection = selectBachmannSymbolsByPath([
      file('case-a/symbols.xml', 'bachmann-symbols'),
      file('case-b/symbols.xml', 'bachmann-symbols'),
      file('loose/Alarm.bin', 'bachmann-alarm'),
    ])
    expect(selection.get('loose/Alarm.bin')?.symbolsPath).toBeUndefined()
    expect(selection.get('loose/Alarm.bin')?.error).toContain('没有唯一匹配')
  })

  it('同目录出现两份候选时拒绝该目录，不把文件名相似当作版本证明', () => {
    const selection = selectBachmannSymbolsByPath([
      file('case/symbols.xml', 'bachmann-symbols'),
      file('case/symbols-old.xml', 'bachmann-symbols'),
      file('case/Alarm.bin', 'bachmann-alarm'),
    ])
    expect(selection.get('case/Alarm.bin')?.error).toContain('同一目录有 2 个')
  })
})
