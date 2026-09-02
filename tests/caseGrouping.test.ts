import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { groupDiagnosticSources, sourceBelongsToCase, sourceIdsToClearCase } from '../src/diagnostics/caseGrouping'
import { decodeObserverDefinition, observerDefinitionAppliedToRecord, parseObserverDeviceDefinition, parseObserverFault, parseObserverFaultHeader } from '../src/diagnostics/observer'
import { parseScadaBeforeFault } from '../src/diagnostics/scada'
import { wallClockMilliseconds } from '../src/diagnostics/timeline'
import type { DiagnosticSource } from '../src/diagnostics/types'

function source(id: string, relativePath: string, extra: Partial<DiagnosticSource> = {}): DiagnosticSource {
  return { id, name: relativePath.split(/[\\/]/).at(-1) || relativePath, relativePath, kind: 'unknown', size: 1, qualities: [], ...extra }
}

describe('诊断案例分组', () => {
  it('同一风机号来自不同案例目录时保持隔离', () => {
    const sources = [
      source('a', 'case-a/beforefault.csv', { turbine: 'BZ15' }),
      source('b', 'case-b/BZ15.flt', { turbine: 'BZ15' }),
      source('c', 'case-c/BZ21.flt', { turbine: 'BZ21' }),
    ]
    const groups = groupDiagnosticSources(sources)
    expect(groups).toHaveLength(3)
    expect(groups.filter((group) => group.turbine === 'BZ15')).toHaveLength(2)
    expect(groups.find((group) => group.sourceIds.includes('a'))?.sourceIds).toEqual(['a'])
    expect(groups.find((group) => group.sourceIds.includes('b'))?.sourceIds).toEqual(['b'])
    expect(groups.find((group) => group.turbine === 'BZ21')?.sourceIds).toEqual(['c'])
    const bz15Labels = groups.filter((group) => group.turbine === 'BZ15').map((group) => group.label)
    expect(new Set(bz15Labels).size).toBe(2)
  })

  it('同一风机号的近时段来源可以合并，远时段来源必须隔离', () => {
    const sources = [
      source('near-scada', 'beforefault-near.csv', { turbine: 'BZ15' }),
      source('near-flt', 'observer-near.flt', { turbine: 'BZ15' }),
      source('far-flt', 'observer-far.flt', { turbine: 'BZ15' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        'beforefault-near.csv': 1_000_000,
        'observer-near.flt': 1_004_000,
        'observer-far.flt': 1_000_000 + 20 * 60_000,
      },
    })
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.sourceIds.includes('near-scada'))?.sourceIds).toEqual(['near-scada', 'near-flt'])
    expect(groups.find((group) => group.sourceIds.includes('far-flt'))?.sourceIds).toEqual(['far-flt'])
  })

  it('明确不同案例目录即使同风机且时间接近也保持隔离', () => {
    const sources = [
      source('a', 'case-a/BZ15.flt', { turbine: 'BZ15' }),
      source('b', 'case-b/beforefault015.csv', { turbine: 'BZ15' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        'case-a/BZ15.flt': 1_000_000,
        'case-b/beforefault015.csv': 1_001_000,
      },
    })

    expect(groups).toHaveLength(2)
  })

  it('近时段不能通过链式相邻扩展成超过五分钟的案例', () => {
    const sources = [
      source('a', 'observer-a.flt', { turbine: 'BZ15' }),
      source('b', 'observer-b.flt', { turbine: 'BZ15' }),
      source('c', 'observer-c.flt', { turbine: 'BZ15' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        'observer-a.flt': 0,
        'observer-b.flt': 4 * 60_000,
        'observer-c.flt': 8 * 60_000,
      },
    })
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.sourceIds.includes('a'))?.sourceIds).toEqual(['a', 'b'])
    expect(groups.find((group) => group.sourceIds.includes('c'))?.sourceIds).toEqual(['c'])
  })

  it('同一故障资料库目录不能覆盖跨多年的可靠记录时间', () => {
    const sources = [
      source('old', '2025.02.02-BZ19变频器总故障/机侧/BZ19-old.flt', { turbine: 'BZ19' }),
      source('recent', '2025.02.02-BZ19变频器总故障/机侧/BZ19-recent.flt', { turbine: 'BZ19' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        '2025.02.02-BZ19变频器总故障/机侧/BZ19-old.flt': Date.UTC(2022, 1, 2),
        '2025.02.02-BZ19变频器总故障/机侧/BZ19-recent.flt': Date.UTC(2025, 1, 2),
      },
    })

    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.sourceIds)).toEqual([['old'], ['recent']])
    expect(groups.every((group) => group.anchorStartMs === group.anchorEndMs)).toBe(true)
  })

  it('同一目录同一风机五分钟内的 AFE、INU 和 SCADA 可以合并', () => {
    const directory = '2025.02.02-BZ19变频器总故障'
    const sources = [
      source('afe', `${directory}/网侧/BZ19-afe.flt`, { kind: 'observer-fault', turbine: 'BZ19' }),
      source('inu', `${directory}/机侧/BZ19-inu.flt`, { kind: 'observer-fault', turbine: 'BZ19' }),
      source('scada', `${directory}/beforefault019.csv`, { kind: 'scada-before-fault', turbine: 'BZ19' }),
    ]
    const start = Date.UTC(2025, 1, 2, 10)
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        [`${directory}/网侧/BZ19-afe.flt`]: start,
        [`${directory}/机侧/BZ19-inu.flt`]: start + 60_000,
        [`${directory}/beforefault019.csv`]: start + 4 * 60_000,
      },
    })

    expect(groups).toHaveLength(1)
    expect(groups[0].sourceIds).toEqual(['afe', 'inu', 'scada'])
    expect(groups[0]).toMatchObject({ anchorStartMs: start, anchorEndMs: start + 4 * 60_000 })
  })

  it('无时间材料不能桥接同目录内两个相隔很远的故障时段', () => {
    const directory = 'BZ19故障资料库'
    const sources = [
      source('early', `${directory}/early.flt`, { turbine: 'BZ19' }),
      source('late', `${directory}/late.flt`, { turbine: 'BZ19' }),
      source('note', `${directory}/现场记录.txt`, { turbine: 'BZ19' }),
      source('archive', `${directory}/待识别.zip`),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        [`${directory}/early.flt`]: Date.UTC(2024, 0, 1),
        [`${directory}/late.flt`]: Date.UTC(2025, 0, 1),
      },
    })

    expect(groups).toHaveLength(3)
    expect(groups.find((group) => group.sourceIds.includes('early'))?.sourceIds).toEqual(['early'])
    expect(groups.find((group) => group.sourceIds.includes('late'))?.sourceIds).toEqual(['late'])
    expect(groups.find((group) => group.sourceIds.includes('note'))).toMatchObject({
      sourceIds: ['note', 'archive'],
      basis: 'unassigned',
      confidence: 'low',
    })
  })

  it('同目录只有一个可靠时段时可保守附着无时间材料', () => {
    const sources = [
      source('alarm', 'case-HG03/Alarm.bin', { turbine: 'HG03' }),
      source('converted', 'case-HG03/alarm.html'),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: { 'case-HG03/Alarm.bin': Date.UTC(2026, 3, 23, 12, 56, 28) },
    })

    expect(groups).toHaveLength(1)
    expect(groups[0].sourceIds).toEqual(['alarm', 'converted'])
  })

  it('Observer .dev 是辅助定义，不会成为未分组诊断案例', () => {
    const sources = [
      source('bz15', 'case-a/BZ15.flt', { turbine: 'BZ15' }),
      source('bz21', 'case-a/BZ21.flt', { turbine: 'BZ21' }),
      source('dev', 'case-a/inu_v2.0.dev', { kind: 'observer-device-definition' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      supportingSourceIdsBySourceId: { bz21: ['dev'] },
    })
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.sourceIds.includes('bz15'))?.sourceIds).toEqual(['bz15'])
    expect(groups.find((group) => group.sourceIds.includes('bz21'))?.sourceIds).toEqual(['bz21'])
    const bz15 = groups.find((group) => group.sourceIds.includes('bz15'))!
    const bz21 = groups.find((group) => group.sourceIds.includes('bz21'))!
    expect(bz21.supportingSourceIds).toEqual(['dev'])
    expect(sourceBelongsToCase(sources[2], bz21)).toBe(true)
    expect(sourceBelongsToCase(sources[2], bz15)).toBe(false)
  })

  it('解析器实际采用的 symbols.xml 可作为多个拆分时段的共享辅助定义', () => {
    const sources = [
      source('early', 'HG03/Alarm_2024.bin', { kind: 'bachmann-alarm', turbine: 'HG03' }),
      source('late', 'HG03/Alarm_2026.bin', { kind: 'bachmann-alarm', turbine: 'HG03' }),
      source('symbols', 'HG03/symbols.xml', { kind: 'bachmann-symbols' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: {
        'HG03/Alarm_2024.bin': Date.UTC(2024, 0, 1),
        'HG03/Alarm_2026.bin': Date.UTC(2026, 0, 1),
      },
      supportingSourceIdsBySourceId: { early: ['symbols'], late: ['symbols'] },
    })

    expect(groups).toHaveLength(2)
    expect(groups.every((group) => group.supportingSourceIds.includes('symbols'))).toBe(true)
    expect(sourceIdsToClearCase(groups[0], groups)).not.toContain('symbols')
  })

  it('一个严格匹配的 .dev 可以作为多个录波案例的辅助定义', () => {
    const sources = [
      source('early', 'early/BZ21.flt', { turbine: 'BZ21' }),
      source('late', 'late/BZ21.flt', { turbine: 'BZ21' }),
      source('dev', 'definitions/inu_v2.0.dev', { kind: 'observer-device-definition' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      supportingSourceIdsBySourceId: { early: ['dev'], late: ['dev'] },
    })
    expect(groups).toHaveLength(2)
    expect(groups.every((group) => group.supportingSourceIds.includes('dev'))).toBe(true)
  })

  it('未被解析器严格匹配的 .dev 不会加入任何案例', () => {
    const sources = [
      source('fault', 'case-a/BZ21.flt', { turbine: 'BZ21' }),
      source('dev', 'case-a/afe_v2.0.dev', { kind: 'observer-device-definition' }),
    ]
    const [group] = groupDiagnosticSources(sources)
    expect(group.sourceIds).toEqual(['fault'])
    expect(group.supportingSourceIds).toEqual([])
    expect(sourceBelongsToCase(sources[1], group)).toBe(false)
  })

  it('同一案例目录下的未标风机文件跟随已标识来源，显式不同风机不合并', () => {
    const sources = [
      source('a', '2026-08-02 22-14-32 BZ15/beforefault.csv', { turbine: 'BZ15' }),
      source('b', '2026-08-02 22-14-32 BZ15/Alarm_2026-08-02-22-14-32_1.bin'),
      source('c', '2026-08-02 22-14-32 BZ21/BZ21.flt', { turbine: 'BZ21' }),
    ]
    const groups = groupDiagnosticSources(sources)
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.turbine === 'BZ15')?.sourceIds).toEqual(['a', 'b'])
    expect(groups.find((group) => group.turbine === 'BZ21')?.sourceIds).toEqual(['c'])
  })

  it('只有时间锚点时按五分钟窗口分组，未提供依据的来源保持未分组', () => {
    const sources = [source('a', 'beforefault-a.csv'), source('b', 'observer-b.flt'), source('c', 'notes.txt')]
    const groups = groupDiagnosticSources(sources, {
      anchorTimesMs: { 'beforefault-a.csv': 10_000, 'observer-b.flt': 290_000 },
    })
    expect(groups).toHaveLength(2)
    const timed = groups.find((group) => group.basis === 'time-window')
    expect(timed?.relativePaths).toEqual(['beforefault-a.csv', 'observer-b.flt'])
    expect(groups.find((group) => group.basis === 'unassigned')?.label).toBe('未分组来源')
  })

  it('可用来源 ID 或相对路径判断当前案例归属', () => {
    const [group] = groupDiagnosticSources([source('a', 'case-a/file.csv')])
    expect(sourceBelongsToCase(source('a', 'case-a/file.csv'), group)).toBe(true)
    expect(sourceBelongsToCase(source('other', 'other/file.csv'), group)).toBe(false)
  })

  it('清空一个案例不会删除其他案例仍在使用的 Observer 定义', () => {
    const sources = [
      source('early', 'early/BZ21.flt', { turbine: 'BZ21' }),
      source('late', 'late/BZ21.flt', { turbine: 'BZ21' }),
      source('dev', 'definitions/inu_v2.0.dev', { kind: 'observer-device-definition' }),
    ]
    const groups = groupDiagnosticSources(sources, {
      supportingSourceIdsBySourceId: { early: ['dev'], late: ['dev'] },
    })
    const early = groups.find((group) => group.sourceIds.includes('early'))!
    const late = groups.find((group) => group.sourceIds.includes('late'))!

    expect(sourceIdsToClearCase(early, groups)).toEqual(new Set(['early']))
    expect(sourceIdsToClearCase(late, [late])).toEqual(new Set(['late', 'dev']))
  })
})

const realBz15Scada = 'E:\\Monstx\\Desktop\\故障数据\\2026.08.03-BZ15变频器PDP故障\\beforefault015_2026-08-02-22-14-32.csv'
const realBz21Flt = 'E:\\Monstx\\Desktop\\故障数据\\BZ21 2 2025-09-20 21#45#27 0x0081.flt'
const realBz21Dev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.4.1（二期）\\devices\\inu_v2.0.dev'

describe.runIf(existsSync(realBz15Scada) && existsSync(realBz21Flt) && existsSync(realBz21Dev))('真实跨风机案例归组', () => {
  it('将 BZ15 SCADA、BZ21 录波和其定义严格分为两个案例', () => {
    const scadaPath = '2026.08.03-BZ15变频器PDP故障/beforefault015_2026-08-02-22-14-32.csv'
    const observerPath = '2025.09.19-BZ21送电后变频器故障/inu/BZ21 2 2025-09-20 21#45#27 0x0081.flt'
    const definitionPath = '2025.09.19-BZ21送电后变频器故障/inu/inu_v2.0.dev'
    const scada = parseScadaBeforeFault(readFileSync(realBz15Scada), 'beforefault015_2026-08-02-22-14-32.csv', scadaPath)
    const definition = parseObserverDeviceDefinition(decodeObserverDefinition(readFileSync(realBz21Dev)), definitionPath)
    const observer = parseObserverFault(readFileSync(realBz21Flt), observerPath, definition)
    const sources = [
      source('bz15-scada', scadaPath, { kind: 'scada-before-fault', turbine: scada.turbine }),
      source('bz21-observer', observerPath, { kind: 'observer-fault', turbine: observer.turbine }),
      source('bz21-definition', definitionPath, { kind: 'observer-device-definition' }),
    ]

    const groups = groupDiagnosticSources(sources, {
      supportingSourceIdsBySourceId: { 'bz21-observer': ['bz21-definition'] },
    })

    expect(observer.turbine).toBe('BZ21')
    expect(observerDefinitionAppliedToRecord(observer, definitionPath)).toBe(true)
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.turbine === 'BZ15')?.sourceIds).toEqual(['bz15-scada'])
    const bz21 = groups.find((group) => group.turbine === 'BZ21')
    expect(bz21?.sourceIds).toEqual(['bz21-observer'])
    expect(bz21?.supportingSourceIds).toEqual(['bz21-definition'])
  })
})

const realBz19Corpus = 'E:\\Monstx\\Desktop\\故障数据\\2025.02.02-BZ19变频器总故障0x00DF'

describe.runIf(process.env.CASE_GROUPING_CORPUS === '1' && existsSync(realBz19Corpus))('真实 BZ19 多年份资料库案例归组', () => {
  it('不会让资料目录覆盖 477 份有效来源的可靠时间边界', () => {
    const paths = readdirSync(realBz19Corpus, { recursive: true, encoding: 'utf8' })
      .map((entry) => `${realBz19Corpus}\\${entry}`)
      .filter((path) => statSync(path).isFile())
    const sources: DiagnosticSource[] = []
    const anchorTimesMs: Record<string, number> = {}
    let invalidObserverCount = 0

    for (const absolutePath of paths) {
      const relativePath = relative(realBz19Corpus, absolutePath).replaceAll('\\', '/')
      if (/\.flt$/i.test(absolutePath)) {
        try {
          const header = parseObserverFaultHeader(readFileSync(absolutePath))
          const id = `observer-${sources.length}`
          sources.push(source(id, relativePath, {
            kind: 'observer-fault', turbine: 'BZ19', side: header.side,
          }))
          anchorTimesMs[relativePath] = wallClockMilliseconds(header.timestamp)
        } catch {
          invalidObserverCount += 1
          sources.push(source(`invalid-observer-${sources.length}`, relativePath, {
            kind: 'observer-fault', turbine: 'BZ19', analysisStatus: 'failed',
          }))
        }
      } else if (/beforefault\d+_.*\.csv$/i.test(absolutePath)) {
        const file = parseScadaBeforeFault(readFileSync(absolutePath), relativePath.split('/').at(-1)!, relativePath)
        const id = `scada-${sources.length}`
        sources.push(source(id, relativePath, { kind: 'scada-before-fault', turbine: file.turbine }))
        if (file.faultMarker) anchorTimesMs[relativePath] = file.faultMarker.time.localTimeMs
      } else {
        sources.push(source(`unknown-${sources.length}`, relativePath, { kind: 'unknown' }))
      }
    }

    const groups = groupDiagnosticSources(sources, { anchorTimesMs })
    const spans = groups.map((group) => (group.anchorEndMs ?? 0) - (group.anchorStartMs ?? 0))
    const years = new Set(groups.flatMap((group) => group.anchorStartMs == null ? [] : [new Date(group.anchorStartMs).getUTCFullYear()]))
    const crossSideGroups = groups.filter((group) => {
      const members = sources.filter((item) => group.sourceIds.includes(item.id))
      return members.some((item) => item.side === 'grid') && members.some((item) => item.side === 'machine')
    })

    expect(paths.filter((path) => /\.flt$/i.test(path))).toHaveLength(463)
    expect(invalidObserverCount).toBe(5)
    expect(sources).toHaveLength(484)
    expect(groups).toHaveLength(143)
    expect(groups.length).toBeGreaterThan(100)
    expect(Math.max(...spans)).toBeLessThanOrEqual(5 * 60_000)
    expect(years).toEqual(new Set([2022, 2023, 2024, 2025]))
    expect(crossSideGroups.length).toBeGreaterThan(0)
    expect(groups.filter((group) => group.basis === 'unassigned')).toHaveLength(1)
    expect(groups.find((group) => group.basis === 'unassigned')?.sourceIds).toHaveLength(7)

    console.info(JSON.stringify({
      sources: sources.length,
      groups: groups.length,
      invalidObserverCount,
      crossSideGroups: crossSideGroups.length,
      maximumSpanMs: Math.max(...spans),
    }))

  })
})
