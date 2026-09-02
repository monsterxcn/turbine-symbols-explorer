import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { recognizeDiagnosticKind } from '../src/diagnostics/fileRecognition'
import {
  HistoryParseError,
  parseFastFoolsGroupsQli,
  parseFastFoolsHistorizedPointsQli,
  parseFastFoolsHistoryCsv,
  parseFastFoolsQliFile,
  parseFastFoolsQliTimestamp,
  parseFastFoolsPointDescriptionsQli,
  parseFastFoolsTurbineDirectoryQli,
  mergeFastFoolsQliFiles,
  buildFastFoolsPointAvailabilityCatalog,
} from '../src/diagnostics/history'

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

describe('FastFools history CSV', () => {
  it('recognizes and parses the two-row FastFools export without relying on the file name', () => {
    const content = [
      ',轴1电流,轴2电流',
      ',UNIT.CI_PitchMotorCurrentS1,UNIT.CI_PitchMotorCurrentS2',
      '2026-04-02 15:30:36,10,20',
      '2026-04-02 15:30:37,11,21',
    ].join('\r\n')
    expect(recognizeDiagnosticKind({ name: 'HG03.csv', size: content.length, textHead: content })).toBe('history-export')
    const file = parseFastFoolsHistoryCsv(bytes(content), 'HG03.csv')
    expect(file).toMatchObject({
      headerStyle: 'fastfools-two-row',
      encoding: 'UTF-8',
      samplePeriodMs: 1_000,
      samplePeriodVerified: true,
      turbine: 'HG03',
    })
    expect(file.headerRows).toEqual([1, 2])
    expect(file.sourceRows).toEqual(Uint32Array.from([3, 4]))
    expect(file.signals.map((signal) => [signal.description, signal.pointName])).toEqual([
      ['轴1电流', 'UNIT.CI_PitchMotorCurrentS1'],
      ['轴2电流', 'UNIT.CI_PitchMotorCurrentS2'],
    ])
  })

  it('parses UTF-8 single-row point exports and keeps missing/nonnumeric cells as NaN', () => {
    const content = [
      '采样时间,INS028.UNIT.CI_PitchCabinetTempS1(变桨轴1轴箱温度)',
      '2026-04-26 16:30:01,35.3',
      '2026-04-26 16:30:02,',
      '2026-04-26 16:30:03,bad',
    ].join('\n')
    const file = parseFastFoolsHistoryCsv(bytes(content), 'point.csv')
    expect(file.headerStyle).toBe('single-row')
    expect(file.signals[0]).toMatchObject({
      pointName: 'INS028.UNIT.CI_PitchCabinetTempS1',
      description: '变桨轴1轴箱温度',
      missingCount: 1,
      invalidCount: 1,
    })
    expect([...file.signals[0].values]).toEqual([35.3, Number.NaN, Number.NaN])
    expect(file.invalidCells.map((cell) => [cell.sourceRow, cell.kind])).toEqual([[3, 'missing'], [4, 'nonnumeric']])
  })

  it('rejects mismatched columns and generic CSV instead of guessing point alignment', () => {
    expect(() => parseFastFoolsHistoryCsv(bytes([
      ',轴1电流,轴2电流',
      ',UNIT.CI_PitchMotorCurrentS1,UNIT.CI_PitchMotorCurrentS2',
      '2026-04-02 15:30:36,10',
    ].join('\n')), 'bad.csv')).toThrow(HistoryParseError)
    expect(() => parseFastFoolsHistoryCsv(bytes('time,value\n2026-04-02 15:30:36,10'), 'generic.csv')).toThrow(/无法识别历史趋势表头/)
  })
})

describe('FastFools QLI cache evidence', () => {
  it('keeps history groups, historized points and point definitions as separate evidence sets', () => {
    expect(parseFastFoolsGroupsQli('@HIS_GROUP_DF\n"THE_1_SEC"\n"THE_1_MIN"')).toEqual([
      { name: 'THE_1_SEC' }, { name: 'THE_1_MIN' },
    ])
    expect(parseFastFoolsHistorizedPointsQli('@ITEM_HIS_DF\n"THE_1_SEC:INS001.UNIT.CI_WindSpeed1","INS001.UNIT.CI_WindSpeed1"')).toEqual([
      { group: 'THE_1_SEC', name: 'INS001.UNIT.CI_WindSpeed1' },
    ])
    expect(parseFastFoolsPointDescriptionsQli('@ITEM_DF\n"INS001.UNIT.CI_WindSpeed1","风速1"')).toEqual([
      { name: 'INS001.UNIT.CI_WindSpeed1', description: '风速1' },
    ])
  })

  it('treats @ITEM_DF station records as a turbine directory, never as measurable point definitions', () => {
    const turbineDirectory = [
      '@FIELDS', 'NAME,DESCRIPTION', '@ITEM_DF',
      '"STATIONS.COMMUNICATION.INS019","BZ19"',
      '"STATIONS.COMMUNICATION.INS020","BZ20"',
    ].join('\n')
    expect(parseFastFoolsTurbineDirectoryQli(turbineDirectory)).toEqual([
      { stationName: 'STATIONS.COMMUNICATION.INS019', controllerInstance: 'INS019', turbine: 'BZ19' },
      { stationName: 'STATIONS.COMMUNICATION.INS020', controllerInstance: 'INS020', turbine: 'BZ20' },
    ])
    expect(() => parseFastFoolsPointDescriptionsQli(turbineDirectory)).toThrow(/风机目录/)

    const file = parseFastFoolsQliFile(bytes(turbineDirectory), 'ITEM_DF_tb.qli')
    expect(file).toMatchObject({
      section: 'ITEM_DF', sourceRole: 'turbine-directory', pointDescriptions: [],
      turbines: [{ controllerInstance: 'INS019', turbine: 'BZ19' }, { controllerInstance: 'INS020', turbine: 'BZ20' }],
    })
    const index = mergeFastFoolsQliFiles([file])
    expect(index.pointDescriptions).toEqual([])
    expect(index.turbines.map((entry) => entry.turbine)).toEqual(['BZ19', 'BZ20'])
  })

  it('parses QLI day-month-year timestamps and keeps source rows in cached series', () => {
    expect(parseFastFoolsQliTimestamp('11-07-2026 09:49:36')).toMatchObject({
      canonical: '2026-07-11T09:49:36', precisionMs: 1_000,
    })
    const file = parseFastFoolsQliFile(bytes([
      '@FIELDS',
      'ITEM_VALUE,SAMPLE_TIME,NAME',
      '@ITEM_HISTORY',
      '109,"11-07-2026 09:49:36","THE_1_SEC:INS021.UNIT.CI_IprCurrentLine1/11-JUL-26 09:49:36.000/Value"',
      '92,"11-07-2026 09:49:37","THE_1_SEC:INS021.UNIT.CI_IprCurrentLine1/11-JUL-26 09:49:37.000/Value"',
    ].join('\r\n')), 'ITEM_HISTORY.qli')
    expect(file.section).toBe('ITEM_HISTORY')
    expect(file.historySeries).toHaveLength(1)
    expect(file.historySeries[0]).toMatchObject({
      group: 'THE_1_SEC', pointName: 'INS021.UNIT.CI_IprCurrentLine1',
      startTime: { canonical: '2026-07-11T09:49:36' },
      samplePeriodMs: 1_000,
    })
    expect([...file.historySeries[0].values]).toEqual([109, 92])
    expect([...file.historySeries[0].sourceRows]).toEqual([4, 5])
  })

  it('streams QLI history rows into separate evidence series without retaining rows after the section', () => {
    const file = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'ITEM_VALUE,SAMPLE_TIME,NAME', '@ITEM_HISTORY',
      '1,"11-07-2026 09:49:36","THE_1_SEC:INS021.UNIT.CI_WindSpeed1/value"',
      ',"11-07-2026 09:49:37","THE_1_SEC:INS021.UNIT.CI_WindSpeed1/value"',
      '2,"11-07-2026 09:49:36","THE_1_MIN:INS021.UNIT.CI_WindSpeed1/value"',
      '@NEXT_SECTION',
      '999,"11-07-2026 09:49:38","THE_1_SEC:INS021.UNIT.CI_WindSpeed1/value"',
    ].join('\n')), 'ITEM_HISTORY.qli')
    expect(file.historySeries).toHaveLength(2)
    expect(file.historySeries).toEqual(expect.arrayContaining([
      expect.objectContaining({
        group: 'THE_1_SEC', pointName: 'INS021.UNIT.CI_WindSpeed1',
        invalidValueCount: 1, sourceRows: expect.any(Uint32Array),
      }),
      expect.objectContaining({ group: 'THE_1_MIN', pointName: 'INS021.UNIT.CI_WindSpeed1' }),
    ]))
    const seconds = file.historySeries.find((series) => series.group === 'THE_1_SEC')!
    expect([...seconds.values]).toEqual([1, Number.NaN])
    expect([...seconds.sourceRows]).toEqual([4, 5])
  })

  it('rejects malformed QLI history names instead of guessing the point', () => {
    expect(() => parseFastFoolsQliFile(bytes([
      '@FIELDS', 'ITEM_VALUE,SAMPLE_TIME,NAME', '@ITEM_HISTORY',
      '1,"11-07-2026 09:49:36","not-a-point"',
    ].join('\n')), 'bad.qli')).toThrow(/无法识别历史值记录/)
  })

  it('builds a conservative exportability catalog instead of treating a point definition as exported data', () => {
    const definition = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'NAME,DESCRIPTION', '@ITEM_DF',
      '"INS001.UNIT.CI_WindSpeed1","风速1"',
      '"INS001.UNIT.CI_PitchMotorCurrentS1","变桨轴1电机电流"',
      '"INS001.UNIT.CI_DefinitionOnly","仅定义点"',
    ].join('\n')), 'ITEM_DF_all.qli')
    const historized = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'NAME,ITEM_NAME', '@ITEM_HIS_DF',
      '"THE_1_SEC:INS001.UNIT.CI_WindSpeed1","INS001.UNIT.CI_WindSpeed1"',
      '"THE_1_SEC:INS001.UNIT.CI_PitchMotorCurrentS1","INS001.UNIT.CI_PitchMotorCurrentS1"',
    ].join('\n')), 'ITEM_HIS_DF.qli')
    const cached = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'ITEM_VALUE,SAMPLE_TIME,NAME', '@ITEM_HISTORY',
      '8,"11-07-2026 09:49:36","THE_1_SEC:INS001.UNIT.CI_WindSpeed1/11-JUL-26 09:49:36.000/Value"',
    ].join('\n')), 'ITEM_HISTORY.qli')
    const exported = parseFastFoolsHistoryCsv(bytes([
      '采样时间,INS001.UNIT.CI_PitchMotorCurrentS1(变桨轴1电机电流)',
      '2026-07-11 09:49:36,12',
      '2026-07-11 09:49:37,13',
    ].join('\n')), 'pitch.csv', 'BZ01/pitch.csv')

    const catalog = buildFastFoolsPointAvailabilityCatalog([exported], [definition, historized, cached])
    expect(catalog.entries.map((entry) => [entry.pointName, entry.availability])).toEqual([
      ['UNIT.CI_PitchMotorCurrentS1', 'actual-export'],
      ['UNIT.CI_WindSpeed1', 'cached-values'],
      ['UNIT.CI_DefinitionOnly', 'definition-only'],
    ])
    expect(catalog.entries[0]).toMatchObject({
      descriptions: ['变桨轴1电机电流'], groups: ['THE_1_SEC'],
      exports: [{ relativePath: 'BZ01/pitch.csv', valueCount: 2 }],
    })
    expect(catalog.entries[1]).toMatchObject({
      groups: ['THE_1_SEC'], cachedValues: [{ relativePath: 'ITEM_HISTORY.qli', valueCount: 1 }],
    })
    expect(catalog.entries[2]).toMatchObject({
      descriptions: ['仅定义点'], exports: [], cachedValues: [], historicalListings: [],
    })
  })
})

const fastFoolsRoot = 'E:\\Monstx\\Desktop\\故障数据\\历史数据导出工具FastFools ExportHisData'
const realTwoRow = 'E:\\Monstx\\Desktop\\故障数据\\HG24-202510210600-1sec.csv'
const realSingleRow = 'E:\\Monstx\\Desktop\\故障数据\\2026.04.26-XZ28变桨\\INS028.UNIT.CI_PitchCabinetTempS1.csv'

describe.runIf(existsSync(realTwoRow) && existsSync(realSingleRow))('real FastFools exports', () => {
  it('parses representative GB18030 two-row and UTF-8 single-row files', () => {
    const oldFile = parseFastFoolsHistoryCsv(readFileSync(realTwoRow), 'HG24-202510210600-1sec.csv', realTwoRow)
    expect(oldFile).toMatchObject({ encoding: 'GB18030', headerStyle: 'fastfools-two-row', samplePeriodMs: 1_000 })
    expect(oldFile.signals.map((signal) => signal.pointName)).toEqual([
      'UNIT.CI_PitchMotorCurrentS1', 'UNIT.CI_PitchMotorCurrentS2', 'UNIT.CI_PitchMotorCurrentS3',
    ])
    const newFile = parseFastFoolsHistoryCsv(readFileSync(realSingleRow), 'INS028.UNIT.CI_PitchCabinetTempS1.csv', realSingleRow)
    expect(newFile).toMatchObject({ encoding: 'UTF-8', headerStyle: 'single-row', turbine: 'XZ28', samplePeriodMs: 1_000 })
    expect(newFile.signals[0]).toMatchObject({
      pointName: 'INS028.UNIT.CI_PitchCabinetTempS1',
      description: '变桨轴1轴箱温度',
    })
  })
})

describe.runIf(existsSync(`${fastFoolsRoot}\\temp\\ITEM_HIS_DF.qli`))('real FastFools QLI cache', () => {
  it('proves the current local cache contains 9 groups, 93 THE_1_SEC historized points and 2666 definitions', () => {
    const groups = parseFastFoolsGroupsQli(readFileSync(`${fastFoolsRoot}\\temp\\HIS_GROUP_DF.qli`, 'utf8'))
    const historized = parseFastFoolsHistorizedPointsQli(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_HIS_DF.qli`, 'utf8'))
    const definitions = parseFastFoolsPointDescriptionsQli(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_DF_all.qli`, 'utf8'))
    expect(groups).toHaveLength(9)
    expect(groups.map((group) => group.name)).toContain('THE_1_SEC')
    expect(historized).toHaveLength(93)
    expect(new Set(historized.map((point) => point.group))).toEqual(new Set(['THE_1_SEC']))
    expect(definitions).toHaveLength(2666)
  })

  it('parses real QLI files as separate source sections and preserves cached values', () => {
    const groupFile = parseFastFoolsQliFile(readFileSync(`${fastFoolsRoot}\\temp\\HIS_GROUP_DF.qli`), 'HIS_GROUP_DF.qli')
    const historizedFile = parseFastFoolsQliFile(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_HIS_DF.qli`), 'ITEM_HIS_DF.qli')
    const definitionFile = parseFastFoolsQliFile(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_DF_all.qli`), 'ITEM_DF_all.qli')
    const turbineFile = parseFastFoolsQliFile(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_DF_tb.qli`), 'ITEM_DF_tb.qli')
    const historyFile = parseFastFoolsQliFile(readFileSync(`${fastFoolsRoot}\\temp\\ITEM_HISTORY.qli`), 'ITEM_HISTORY.qli')
    expect(groupFile.groups).toHaveLength(9)
    expect(historizedFile.historizedPoints).toHaveLength(93)
    expect(definitionFile).toMatchObject({ sourceRole: 'global-point-directory' })
    expect(definitionFile.pointDescriptions).toHaveLength(2_666)
    expect(turbineFile).toMatchObject({ sourceRole: 'turbine-directory', pointDescriptions: [] })
    expect(turbineFile.turbines).toHaveLength(25)
    expect(turbineFile.turbines[18]).toMatchObject({ controllerInstance: 'INS019', turbine: 'BZ19' })
    expect(historyFile.historySeries).toHaveLength(1)
    expect(historyFile.historySeries[0].values).toHaveLength(51_002)
    expect(historyFile.historySeries[0].pointName).toBe('INS021.UNIT.CI_IprCurrentLine1')
    expect(historyFile.historySeries[0].samplePeriodMs).toBe(1_000)
  })
})
