import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseFastFoolsHistoryCsv } from '../src/diagnostics/history'

const root = 'E:\\Monstx\\Desktop\\故障数据'

function csvFiles(directory: string): string[] {
  const result: string[] = []
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    const stat = statSync(path)
    if (stat.isDirectory()) result.push(...csvFiles(path))
    else if (/\.csv$/i.test(name) && !/^beforefault/i.test(name)) result.push(path)
  }
  return result
}

describe.skipIf(!existsSync(root))('FastFools/history CSV corpus', () => {
  it('parses every non-SCADA history export in the real fault corpus', { timeout: 20_000 }, () => {
    const files = csvFiles(root)
    const parsed = []
    const rejected: string[] = []
    for (const path of files) {
      const bytes = readFileSync(path)
      // One legacy file named BZ24轴柜一温度.csv is a quoted SCADA report whose name lacks beforefault.
      const utf8Head = bytes.subarray(0, 200).toString('utf8')
      if (/^"?报表名称[：:",]/.test(utf8Head)) continue
      try {
        parsed.push(parseFastFoolsHistoryCsv(bytes, path.replace(/^.*[\\/]/, ''), path))
      } catch (reason) {
        rejected.push(`${path}: ${reason instanceof Error ? reason.message : String(reason)}`)
      }
    }
    expect(rejected).toEqual([])
    expect(parsed).toHaveLength(65)
    expect(parsed.filter((file) => file.encoding === 'GB18030')).toHaveLength(37)
    expect(parsed.filter((file) => file.encoding === 'UTF-8')).toHaveLength(28)
    expect(parsed.filter((file) => file.headerStyle === 'fastfools-two-row')).toHaveLength(37)
    expect(parsed.filter((file) => file.headerStyle === 'single-row')).toHaveLength(28)
    expect(Math.max(...parsed.map((file) => file.timestamps.length))).toBe(113_401)
    expect(Math.max(...parsed.map((file) => file.signals.length))).toBe(41)
    expect(new Set(parsed.map((file) => file.samplePeriodMs))).toEqual(new Set([1_000, 60_000, 86_400_000]))
    expect(parsed.reduce((sum, file) => sum + file.reversedTimestampCount, 0)).toBe(0)
    expect(parsed.filter((file) => file.gapCount).map((file) => ({
      file: file.fileName,
      interval: file.samplePeriodMs,
      gaps: file.gapCount,
    }))).toEqual([
      { file: 'BZ12.csv', interval: 1_000, gaps: 1 },
      { file: 'HG08-generatorbrusherror.csv', interval: 86_400_000, gaps: 29 },
      { file: 'HG08-generatorbrushwarning.csv', interval: 86_400_000, gaps: 61 },
      { file: 'HG13-PitchTemp.csv', interval: 60_000, gaps: 2 },
      { file: 'BZ03-1SEC-PITCH.csv', interval: 1_000, gaps: 1 },
    ])
  })
})
