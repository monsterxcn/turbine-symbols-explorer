import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import {
  historyTrendSummaries,
  historySourceSummaries,
  observerSignalGroup,
  observerSignalSummaries,
  observerBatchComparisons,
  pitchComparisons,
  summarizeNumericValues,
} from '../src/diagnostics/analysis'
import { parseFastFoolsHistoryCsv } from '../src/diagnostics/history'
import type { BachmannNumericFile } from '../src/diagnostics/bachmann'
import type { ObserverFaultRecord } from '../src/diagnostics/observer'
import { decodeObserverDefinition, parseObserverDeviceDefinition, parseObserverFault } from '../src/diagnostics/observer'
import { parseBachmannNumericFile, parseBachmannNumericSymbols } from '../src/diagnostics/bachmann'

describe('故障数据描述性分析', () => {
  it('统计有限值、触发点和最大相邻变化，不把 NaN 当成零', () => {
    expect(summarizeNumericValues([1, Number.NaN, 5, 2], 2)).toMatchObject({
      count: 4,
      finiteCount: 3,
      minimum: 1,
      maximum: 5,
      average: 8 / 3,
      first: 1,
      last: 2,
      atValue: 5,
      beforeValue: undefined,
      afterValue: 2,
      change: 1,
      largestAdjacentChange: 4,
      largestAdjacentIndex: 2,
    })
  })

  it('按名称把 Observer 关键通道分组，并保留触发点统计', () => {
    expect(observerSignalGroup('mpr_udc', 'DC bus')).toBe('dc-bus')
    expect(observerSignalGroup('mpr_ia', 'phase current')).toBe('current')
    const record: ObserverFaultRecord = {
      fileName: 'BZ21.flt',
      header: {
        formatMarker: 100,
        deviceId: 'inu_v2.0',
        side: 'machine',
        faultCode: 0x81,
        faultCodeHex: '0x0081',
        timestamp: '2025-09-20T21:45:27',
        timestampDate: new Date(),
        sampleLength: 3,
        sampleDivisor: 1,
        samplePeriodMs: 0.5,
        postTriggerSamples: 1,
        triggerSampleIndex: 2,
        channelCount: 2,
        channelAddresses: [1, 2],
        dataOffset: 100,
        expectedDataBytes: 24,
        trailingBytes: 0,
      },
      channels: [
        {
          index: 0,
          address: 1,
          addressHex: '0x0001',
          raw: Float64Array.from([1, 2, 4]),
          engineering: Float64Array.from([1, 2, 4]),
          qualities: [],
          definition: { section: 'var', name: 'mpr_ia', address: 1, hint: 'phase current', unit: 'A', qbit: 0, type: 'signed' },
        },
        {
          index: 1,
          address: 2,
          addressHex: '0x0002',
          raw: Float64Array.from([100, 101, 102]),
          engineering: Float64Array.from([100, 101, 102]),
          qualities: [],
          definition: { section: 'var', name: 'mpr_udc', address: 2, hint: 'DC bus', unit: 'V', qbit: 0, type: 'signed' },
        },
      ],
      qualities: [],
    }
    expect(observerSignalSummaries(record).map((item) => item.group)).toEqual(['current', 'dc-bus'])
    expect(observerSignalSummaries(record)[0].statistics).toMatchObject({
      atValue: 4,
      minimum: 1,
      maximum: 4,
    })
  })

  it('Observer 批量比较只对齐同设备同侧别同地址，定义冲突时退回原始值', () => {
    const make = (fileName: string, deviceId: string, side: 'grid' | 'machine', definitionName: string): ObserverFaultRecord => ({
      fileName,
      turbine: 'BZ21',
      header: {
        formatMarker: 100, deviceId, side, faultCode: 0x81, faultCodeHex: '0x0081',
        timestamp: '2025-09-20T21:45:27', timestampDate: new Date(), sampleLength: 3,
        sampleDivisor: 1, samplePeriodMs: 0.5, postTriggerSamples: 1, triggerSampleIndex: 2,
        channelCount: 1, channelAddresses: [1], dataOffset: 100, expectedDataBytes: 6, trailingBytes: 0,
      },
      channels: [{
        index: 0, address: 1, addressHex: '0x0001', raw: Float64Array.from([1, 2, 3]),
        engineering: Float64Array.from([10, 20, 30]), qualities: [],
        definition: { section: 'var', name: definitionName, address: 1, hint: definitionName, unit: 'A', qbit: 1, type: 'signed' },
      }],
      qualities: [],
    })
    const first = make('one.flt', 'inu_v2.0', 'machine', 'current')
    const second = make('two.flt', 'inu_v2.0', 'machine', 'renamed-current')
    const otherSide = make('grid.flt', 'afe_v2.0', 'grid', 'current')
    const groups = observerBatchComparisons([first, second, otherSide])

    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ deviceId: 'inu_v2.0', side: 'machine' })
    expect(groups[0].channels[0]).toMatchObject({ addressHex: '0x0001', mode: 'raw', definitionVerified: false })
    expect(groups[0].records.map((record) => record.values[0].trigger)).toEqual([3, 3])
  })

  it('只对角度/电流/温度等严格同族的三支 Pitch 通道计算离散度', () => {
    const file: BachmannNumericFile = {
      kind: 'pitch',
      sourceFile: 'Pitch.bin',
      channelsVersion: 1,
      controllerCycleSeconds: 0.01,
      channels: [
        ...(['A1', 'A2', 'A3'].map((blade, index) => ({
          index,
          name: 'CI_PitchPosition' + blade,
          sourceName: 'CI_PitchPosition' + blade,
          unit: '',
          displayUnit: 'deg',
          dataType: 'double',
        }))),
        ...(['S1', 'S2', 'S3'].map((blade, index) => ({
          index: index + 3,
          name: 'CI_PitchHeartBeat' + blade,
          sourceName: 'CI_PitchHeartBeat' + blade,
          unit: '',
          displayUnit: '',
          dataType: 'bool',
        }))),
      ],
      records: [
        { sourceFile: 'Pitch.bin', byteOffset: 4, rowIndex: 0, values: Float64Array.from([1, 1.2, 1.1, 1, 0, 1]), originalTime: 0, relativeTime: 0 },
        { sourceFile: 'Pitch.bin', byteOffset: 100, rowIndex: 1, values: Float64Array.from([2, 3, 2.5, 1, 1, 1]), originalTime: 0, relativeTime: 0 },
      ],
      rowBytes: 56,
      trailingBytes: 0,
      qualities: [],
    }
    const comparisons = pitchComparisons(file)
    expect(comparisons).toHaveLength(1)
    expect(comparisons[0]).toMatchObject({
      family: 'CI_PitchPosition',
      completeSampleCount: 2,
      firstSpread: 0.19999999999999996,
      maximumSpread: 1,
      maximumSpreadIndex: 1,
      valuesAtMaximum: [2, 3, 2.5],
    })
  })

  it('长趋势摘要保留缺失值和采样质量', () => {
    const file = parseFastFoolsHistoryCsv(new TextEncoder().encode([
      '采样时间,UNIT.CabinetTemp',
      '2026-08-02 00:00:00,10',
      '2026-08-02 00:00:01,',
      '2026-08-02 00:00:02,14',
      '2026-08-02 00:00:03,20',
    ].join('\n')), 'history.csv')
    expect(historyTrendSummaries([file])[0]).toMatchObject({
      pointName: 'UNIT.CabinetTemp',
      sampleCount: 4,
      finiteCount: 3,
      minimum: 10,
      maximum: 20,
      firstHalfAverage: 10,
      secondHalfAverage: 17,
      halfChange: 7,
      invalidCount: 1,
      samplePeriodMs: 1000,
    })
  })

  it('多点位 CSV 的共享时间异常不会在来源摘要中按列重复累计', () => {
    const file = parseFastFoolsHistoryCsv(new TextEncoder().encode([
      '采样时间,UNIT.CabinetTemp,UNIT.HydraulicPressure',
      '2026-08-02 00:00:00,10,100',
      '2026-08-02 00:00:01,11,101',
      '2026-08-02 00:00:04,12,102',
    ].join('\n')), 'history.csv')
    const source = historySourceSummaries(historyTrendSummaries([file]))[0]
    expect(source).toMatchObject({ seriesCount: 2, gapCount: 1, duplicateTimestampCount: 0, reversedTimestampCount: 0 })
  })
})

const realPitchRoot = 'E:\\Monstx\\Desktop\\故障数据\\2026-04-23 12-56-28 HG03'
const realObserver = 'E:\\Monstx\\Desktop\\故障数据\\BZ21 2 2025-09-20 21#45#27 0x0081.flt'
const realObserverDev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.4.1（二期）\\devices\\inu_v2.0.dev'

describe.runIf(
  existsSync(realObserver) && existsSync(realObserverDev) &&
  existsSync(realPitchRoot + '\\symbols.xml') && existsSync(realPitchRoot + '\\Pitch_2025-06-06-12-37-12_62.bin'),
)('真实 Observer 与 HG03 Pitch 描述性分析', () => {
  it('按已匹配的定义提取关键 Observer 通道组，并只将严格三支的 Pitch 角度纳入对比', () => {
    const definition = parseObserverDeviceDefinition(decodeObserverDefinition(readFileSync(realObserverDev)), realObserverDev)
    const observer = parseObserverFault(readFileSync(realObserver), realObserver, definition)
    const observerGroups = new Set(observerSignalSummaries(observer).map((item) => item.group))
    for (const group of ['voltage', 'current', 'dc-bus', 'speed', 'status']) expect(observerGroups.has(group)).toBe(true)
    expect(observer.channels.filter((channel) => !channel.definition)).toHaveLength(0)

    const xml = readFileSync(realPitchRoot + '\\symbols.xml', 'utf8')
    const pitch = parseBachmannNumericFile(
      readFileSync(realPitchRoot + '\\Pitch_2025-06-06-12-37-12_62.bin'),
      realPitchRoot + '\\Pitch_2025-06-06-12-37-12_62.bin',
      parseBachmannNumericSymbols(xml, 'pitch'),
    )
    const comparisons = pitchComparisons(pitch)
    expect(comparisons.some((item) => item.family === 'CI_PitchPosition')).toBe(true)
    expect(comparisons.every((item) => !item.family.includes('HeartBeat'))).toBe(true)
    expect(comparisons.find((item) => item.family === 'CI_PitchPosition')?.completeSampleCount).toBe(94)
  })
})
