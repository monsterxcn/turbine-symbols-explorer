import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseScadaBeforeFault } from '../src/diagnostics/scada'

const corpusRoot = 'E:\\Monstx\\Desktop\\故障数据'
const enabled = process.env.SCADA_CORPUS === '1' && existsSync(corpusRoot)

function beforeFaultFiles(root: string): string[] {
  const result: string[] = []
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (
        entry.isFile() && extname(entry.name).toLowerCase() === '.csv' &&
        /^beforefault\d*_/i.test(entry.name)
      ) result.push(path)
    }
  }
  visit(root)
  return result.sort()
}

function increment(map: Map<string, number>, key: string | number) {
  const value = String(key)
  map.set(value, (map.get(value) ?? 0) + 1)
}

describe.runIf(enabled)('SCADA 全量真实语料审计', () => {
  it('每个 beforefault CSV 都能严格解析且保留结构画像', () => {
    const paths = beforeFaultFiles(corpusRoot)
    const encodings = new Map<string, number>()
    const trendRows = new Map<string, number>()
    const eventRows = new Map<string, number>()
    const precisions = new Map<string, number>()
    const signalCounts = new Map<string, number>()
    const issues = new Map<string, number>()
    const failures: string[] = []
    const issueExamples = new Map<string, string[]>()
    const trendRowExamples = new Map<string, string[]>()
    for (const path of paths) {
      try {
        const file = parseScadaBeforeFault(readFileSync(path), path, path)
        increment(encodings, file.encoding)
        increment(trendRows, file.trend.timestamps.length)
        if (file.trend.timestamps.length !== 601) {
          const key = String(file.trend.timestamps.length)
          const examples = trendRowExamples.get(key) ?? []
          if (examples.length < 3) examples.push(path)
          trendRowExamples.set(key, examples)
        }
        increment(eventRows, file.eventSection?.events.length ?? -1)
        increment(precisions, file.trend.timestamps[0]?.precisionMs ?? 0)
        increment(signalCounts, file.trend.columns.length)
        for (const quality of file.qualities) {
          if (quality.code !== 'valid') {
            increment(issues, quality.code)
            const examples = issueExamples.get(quality.code) ?? []
            if (examples.length < 5) examples.push(path)
            issueExamples.set(quality.code, examples)
          }
        }
      } catch (error) {
        failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    console.info(JSON.stringify({
      fileCount: paths.length,
      encodings: Object.fromEntries(encodings),
      trendRows: Object.fromEntries([...trendRows].sort((a, b) => Number(a[0]) - Number(b[0]))),
      eventRows: Object.fromEntries([...eventRows].sort((a, b) => Number(a[0]) - Number(b[0]))),
      precisions: Object.fromEntries(precisions),
      signalCounts: Object.fromEntries(signalCounts),
      issues: Object.fromEntries(issues),
      issueExamples: Object.fromEntries(issueExamples),
      trendRowExamples: Object.fromEntries(trendRowExamples),
      failures,
    }, null, 2))
    // 1,175 是已建立的语料基线；新增现场文件会扩大门禁，所有发现的文件都必须成功解析。
    expect(paths.length).toBeGreaterThanOrEqual(1_175)
    expect(failures).toEqual([])
  }, 60_000)
})
