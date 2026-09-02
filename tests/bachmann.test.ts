import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  bachmannAlarmHtml,
  bachmannNumericFilesTsv,
  bachmannStateHtml,
  BachmannParseError,
  parseBachmannAlarmFile,
  parseBachmannAlarmSymbols,
  parseBachmannStateFile,
  parseBachmannStateSymbols,
  parseBachmannNumericFile,
  parseBachmannNumericSymbols,
} from '../src/diagnostics/bachmann'

const syntheticSymbols = `<Controller><Channels>
<Channel><Name>P_ControllerCycleTime</Name><InitialValue>0.01</InitialValue></Channel>
<Channel><Name>P_ChannelsVersionNumber</Name><InitialValue>1234</InitialValue></Channel>
<Channel><Name>A_First</Name><DisplayNameen_GB>First &amp; Primary</DisplayNameen_GB><AlarmLevel>RF</AlarmLevel><AlarmReset>MR</AlarmReset><AlarmCategory>Fault</AlarmCategory></Channel>
<Channel><Name>A_Second</Name><Descriptionen_GB>Second</Descriptionen_GB><AlarmLevel>RW</AlarmLevel><AlarmReset>AT</AlarmReset></Channel>
</Channels></Controller>`

function alarmBytes(options: { version?: number; tail?: number[] } = {}) {
  const tail = options.tail ?? []
  const bytes = new Uint8Array(4 + 3 * 16 + tail.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, options.version ?? 1234, true)
  const rows = [
    { index: 1, seconds: 1_749_131_670n, cycle: 45 },
    { index: 2, seconds: 1_749_131_670n, cycle: 45 },
    { index: -1, seconds: 1_749_131_725n, cycle: 1 },
  ]
  rows.forEach((row, index) => {
    const offset = 4 + index * 16
    view.setInt32(offset, row.index, true)
    view.setBigUint64(offset + 4, row.seconds, true)
    view.setInt32(offset + 12, row.cycle, true)
  })
  bytes.set(tail, 4 + 3 * 16)
  return bytes
}

describe('巴赫曼 Alarm 二进制', () => {
  it('从 symbols 提取控制周期、版本和稳定的报警顺序', () => {
    const symbols = parseBachmannAlarmSymbols(syntheticSymbols)
    expect(symbols).toMatchObject({ channelsVersion: 1234, controllerCycleSeconds: 0.01 })
    expect(symbols.alarms.map((alarm) => alarm.displayName)).toEqual(['First & Primary', 'Second'])
  })

  it('解析 ON/OFF、控制周期毫秒、来源偏移和首发同周期组', () => {
    const result = parseBachmannAlarmFile(alarmBytes({ tail: Array(12).fill(0) }), 'Alarm.bin', parseBachmannAlarmSymbols(syntheticSymbols))
    expect(result.trailingBytes).toBe(12)
    expect(result.records.map((record) => ({
      offset: record.byteOffset,
      state: record.raised,
      time: record.controllerLocalTimestamp,
      role: record.sequenceRole,
      name: record.definition.displayName,
    }))).toEqual([
      { offset: 4, state: true, time: '2025-06-05T13:54:30.450', role: 'first-raised', name: 'First & Primary' },
      { offset: 20, state: true, time: '2025-06-05T13:54:30.450', role: 'coincident-first', name: 'Second' },
      { offset: 36, state: false, time: '2025-06-05T13:55:25.010', role: 'cleared', name: 'First & Primary' },
    ])
  })

  it('拒绝错误版本和非零截断残片', () => {
    const symbols = parseBachmannAlarmSymbols(syntheticSymbols)
    expect(() => parseBachmannAlarmFile(alarmBytes({ version: 99 }), 'x.bin', symbols)).toThrow(/拒绝错误映射/)
    try {
      parseBachmannAlarmFile(alarmBytes({ tail: [1, 2, 3] }), 'x.bin', symbols)
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(BachmannParseError)
      expect((error as BachmannParseError).code).toBe('truncated')
    }
  })
})

const realFolder = 'E:\\Monstx\\Desktop\\故障数据\\2026-04-23 12-56-28 HG03'
const realSymbols = `${realFolder}\\symbols.xml`
const realAlarm = `${realFolder}\\Alarm_2025-06-05-13-54-30_57.bin`
const realState = `${realFolder}\\State_2025-06-05-14-11-22_69.bin`
const realPitch = `${realFolder}\\Pitch_2025-06-06-12-37-12_62.bin`
const realTrip = `${realFolder}\\Trip_2025-06-06-12-18-25_13.bin`
const realStats = `${realFolder}\\Stats_2025-06-06-10-36-00_10.bin`
const oldConverterFolder = 'tmp\\binary-converter-analysis'

function realFiles(prefix: string): string[] {
  return readdirSync(realFolder)
    .filter((name) => name.startsWith(`${prefix}_`) && name.endsWith('.bin'))
    .sort()
    .map((name) => `${realFolder}\\${name}`)
}

describe.runIf(existsSync(realSymbols) && existsSync(realAlarm))('真实巴赫曼 Alarm 黄金样本', () => {
  it('与旧转换器的首发记录、版本、数量和尾部行为一致', () => {
    const symbols = parseBachmannAlarmSymbols(readFileSync(realSymbols, 'utf8'))
    const result = parseBachmannAlarmFile(readFileSync(realAlarm), realAlarm, symbols)
    expect(symbols).toMatchObject({
      channelsVersion: 1_487_687_284,
      controllerCycleSeconds: 0.01,
    })
    expect(symbols.alarms).toHaveLength(486)
    expect(result.records).toHaveLength(639)
    expect(result.trailingBytes).toBe(12)
    expect(result.records[0]).toMatchObject({
      byteOffset: 4,
      rawIndex: 74,
      raised: true,
      controllerLocalTimestamp: '2025-06-05T13:54:30.450',
      sequenceRole: 'first-raised',
      definition: {
        name: 'A_PitchSafetyChainFromMainS3',
        displayName: 'PitchSafetyChainFromMainS3',
        level: 'RP',
        reset: 'MR',
      },
    })
    expect(result.records[13]).toMatchObject({
      rawIndex: 320,
      controllerLocalTimestamp: '2025-06-05T13:55:03.290',
      definition: { displayName: 'Ss Overspeed1 Error', level: 'RF' },
    })
    expect(result.records[14]).toMatchObject({
      rawIndex: -2,
      raised: false,
      controllerLocalTimestamp: '2025-06-05T13:55:25.010',
      definition: { displayName: 'Tower Base Key Switch Manual' },
    })
  })
})

describe.runIf(
  existsSync(realSymbols) && existsSync(realPitch) && existsSync(realTrip) && existsSync(realStats),
)('真实巴赫曼数值日志黄金样本', () => {
  const xml = readFileSync(realSymbols, 'utf8')

  it('Pitch 按 P 标识解析 double 时间和 53 个 double 通道', () => {
    const symbols = parseBachmannNumericSymbols(xml, 'pitch')
    const result = parseBachmannNumericFile(readFileSync(realPitch), realPitch, symbols)
    expect(symbols.channels).toHaveLength(53)
    expect(symbols.channels.slice(0, 4).map((channel) => channel.name)).toEqual([
      'CO_PitchNotEfc', 'CI_AllBladesAtFeather', 'CI_PitchHeartBeatS1', 'CI_PitchHeartBeatS2',
    ])
    expect(result).toMatchObject({ rowBytes: 432, trailingBytes: 348 })
    expect(result.records).toHaveLength(94)
    expect(symbols.channels.find((channel) => channel.name === 'CI_PitchPositionA1')).toMatchObject({
      unit: '',
      displayUnit: 'deg',
    })
    expect(result.qualities).toContainEqual(expect.objectContaining({
      code: 'invalid-timestamp',
      severity: 'warning',
    }))
    expect([...result.records[0].values.slice(0, 5)]).toEqual([1, 1, 0, 1, 0])
    expect(result.records[0].values[5]).toBeCloseTo(1.55264496803284, 12)
    expect(result.records[0].values[6]).toBeCloseTo(1.55316853523254, 12)
    expect(result.records[0].values[7]).toBeCloseTo(1.55299401283264, 12)
  })

  it('Trip 按 T 标识解析 float32 通道和控制器本地时间', () => {
    const symbols = parseBachmannNumericSymbols(xml, 'trip')
    const result = parseBachmannNumericFile(readFileSync(realTrip), realTrip, symbols)
    expect(symbols.channels.map((channel) => channel.name)).toEqual([
      'CI_PcsMeasuredGeneratorSpeed', 'CI_PcsMeasuredElectricalTorque', 'CI_PcsActivePower',
      'S_ControllerActualCallPeriod', 'S_YawStateCounter', 'D_FilteredTransmissionSpeedMismatch',
      'D_TShortVibNacelleSideSideAcceleration', 'D_TShortVibNacelleForeAftAcceleration',
    ])
    expect(result).toMatchObject({ rowBytes: 44, trailingBytes: 28 })
    expect(result.records).toHaveLength(232)
    expect([...result.records[0].values]).toEqual([
      0, 0, 0, 0.009967000223696232, 3385.77001953125, 0.6420487761497498,
      0.001413510530255735, 0.0004582077090162784,
    ])
    expect(result.records[0]).toMatchObject({
      unixLikeSeconds: 1_749_212_305,
      cycleOffset: 0,
      controllerLocalTimestamp: '2025-06-06T12:18:25.000',
      relativeTime: 0,
    })
  })

  it('Stats 按 R/M/S/D/A 顺序派生 17 个 float32 列', () => {
    const symbols = parseBachmannNumericSymbols(xml, 'stats')
    const result = parseBachmannNumericFile(readFileSync(realStats), realStats, symbols)
    expect(symbols.channels).toHaveLength(17)
    expect(symbols.channels.slice(0, 6).map((channel) => channel.name)).toEqual([
      'CI_PcsMeasuredGeneratorSpeed_Minimum', 'CI_PcsMeasuredGeneratorSpeed_Maximum',
      'CI_PcsMeasuredGeneratorSpeed_Std_Deviation', 'CI_PcsMeasuredGeneratorSpeed_Average',
      'CI_PcsMeasuredElectricalTorque_Minimum', 'CI_PcsMeasuredElectricalTorque_Maximum',
    ])
    expect(result).toMatchObject({ rowBytes: 80, trailingBytes: 44 })
    expect(result.records).toHaveLength(25)
    expect(result.records[0].values[12]).toBeCloseTo(0.00499, 7)
    expect(result.records[0].values[13]).toBeCloseTo(0.016089, 7)
    expect(result.records[0]).toMatchObject({
      controllerLocalTimestamp: '2025-06-06T10:36:00.000',
      relativeTime: 0,
    })
  })
})

describe.runIf(existsSync(realSymbols) && existsSync(realState))('真实巴赫曼 State 黄金样本', () => {
  it('保留原始状态记录，并按同一控制周期生成旧 HTML 兼容行', () => {
    const symbols = parseBachmannStateSymbols(readFileSync(realSymbols, 'utf8'))
    const result = parseBachmannStateFile(readFileSync(realState), realState, symbols)
    expect(symbols.machines.map((machine) => [machine.name, machine.states.length])).toEqual([
      ['Controller', 130], ['Pcs', 27], ['Yaw', 34], ['YawDrive', 24],
      ['PitchSystem', 10], ['YawBrake', 5],
    ])
    expect(result.records).toHaveLength(511)
    expect(result.rows).toHaveLength(438)
    expect(result.trailingBytes).toBe(16)
    expect(result.records[0]).toMatchObject({
      byteOffset: 4,
      machineIndex: 2,
      stateIndex: 28,
      controllerLocalTimestamp: '2025-06-05T14:11:22.560',
      stateName: 'YawManualStopped',
      machine: { name: 'Yaw', channelName: 'S_YawState' },
    })
    expect(result.records[1]).toMatchObject({
      controllerLocalTimestamp: '2025-06-05T14:11:28.890',
      stateName: 'YawManualCcw',
    })
    expect(result.rows[3]).toMatchObject({
      controllerLocalTimestamp: '2025-06-05T14:11:28.910',
      changes: [
        { machineName: 'YawDrive', stateName: 'YawDriveCcwWaitForBrakeOverlap' },
        { machineName: 'YawBrake', stateName: 'YawBrakeYawBrakeHalfEnter' },
      ],
    })
    expect(result.rows[3].records[1].displayStateName).toBe('YawBrakeHalfEnter')
  })
})

describe.runIf(
  existsSync(realSymbols) && existsSync(`${oldConverterFolder}\\alarm.html`) &&
  existsSync(`${oldConverterFolder}\\state.html`) && existsSync(`${oldConverterFolder}\\pitch.txt`) &&
  existsSync(`${oldConverterFolder}\\trip.txt`) && existsSync(`${oldConverterFolder}\\stats.txt`),
)('BinaryFileConverter 真实输出兼容对照', () => {
  const xml = readFileSync(realSymbols, 'utf8')

  it('State HTML 保持旧转换器全部行的顺序，并保留旧工具漏掉的 2 条完整末记录', () => {
    const symbols = parseBachmannStateSymbols(xml)
    const files = realFiles('State').map((path) => parseBachmannStateFile(readFileSync(path), path, symbols))
    const generatedRows = bachmannStateHtml(files).split(/\r?\n/).filter((line) => line.startsWith('<tr><td class="body">'))
    const oldRows = readFileSync(`${oldConverterFolder}\\state.html`, 'utf8').split(/\r?\n/)
      .filter((line) => line.startsWith('<tr><td class="body">'))
    let generatedIndex = 0
    const extra: string[] = []
    for (const oldRow of oldRows) {
      while (generatedRows[generatedIndex] !== oldRow && generatedIndex < generatedRows.length) {
        extra.push(generatedRows[generatedIndex++])
      }
      expect(generatedRows[generatedIndex], `旧 State 行未按原顺序出现：${oldRow}`).toBe(oldRow)
      generatedIndex += 1
    }
    extra.push(...generatedRows.slice(generatedIndex))
    expect(oldRows).toHaveLength(1_694)
    expect(generatedRows).toHaveLength(1_696)
    expect(extra).toEqual([
      expect.stringContaining('2025/06/06 11:21:50.110'),
      expect.stringContaining('2026/04/22 13:19:58.510'),
    ])
  })

  it.each([
    ['Pitch', 'pitch', 'pitch.txt'],
    ['Trip', 'trip', 'trip.txt'],
    ['Stats', 'stats', 'stats.txt'],
  ] as const)('%s TXT 与旧转换器逐行逐值一致，并仅保留已证实的完整末记录', (prefix, kind, oldFile) => {
    const symbols = parseBachmannNumericSymbols(xml, kind)
    const files = realFiles(prefix).map((path) => parseBachmannNumericFile(readFileSync(path), path, symbols))
    const rows = (text: string) => {
      const lines = text.split(/\r?\n/)
      if (lines.at(-1) === '') lines.pop()
      return lines.map((line) => line.split('\t'))
    }
    const generated = rows(bachmannNumericFilesTsv(files))
    const old = rows(readFileSync(`${oldConverterFolder}\\${oldFile}`, 'utf8'))
    expect(generated[0]).toEqual(old[0])
    expect(generated.length - old.length).toBe(kind === 'pitch' ? 0 : 1)
    for (let row = 1; row < old.length; row += 1) {
      expect(generated[row]).toHaveLength(old[row].length)
      for (let column = 0; column < old[row].length; column += 1) {
        const expected = Number(old[row][column])
        const actual = Number(generated[row][column])
        expect(Number.isFinite(actual), `${prefix} 第 ${row} 行第 ${column} 列不是数值`).toBe(true)
        expect(actual, `${prefix} 第 ${row} 行第 ${column} 列`).toBeCloseTo(expected, 11)
      }
    }
  })

  it('Alarm 对旧工具保留的 2717 行逐行一致，并明确保留其漏掉的 7 条二进制记录', () => {
    const symbols = parseBachmannAlarmSymbols(xml)
    const files = realFiles('Alarm').map((path) => parseBachmannAlarmFile(readFileSync(path), path, symbols))
    const generatedRows = bachmannAlarmHtml(files).split('\r\n').filter((line) => line.startsWith('<tr><td bgcolor="black"'))
    const oldRows = readFileSync(`${oldConverterFolder}\\alarm.html`, 'utf8').split(/\r?\n/)
      .filter((line) => line.startsWith('<tr><td bgcolor="black"'))
    const remaining = new Map<string, number>()
    for (const row of generatedRows) remaining.set(row, (remaining.get(row) || 0) + 1)
    for (const row of oldRows) {
      const count = remaining.get(row) || 0
      expect(count, `旧 Alarm 行未在新导出中找到：${row}`).toBeGreaterThan(0)
      remaining.set(row, count - 1)
    }
    const extra = [...remaining.entries()].flatMap(([row, count]) => Array(Math.max(0, count)).fill(row))
    expect(oldRows).toHaveLength(2_717)
    expect(generatedRows).toHaveLength(2_724)
    expect(extra).toHaveLength(7)
    expect(extra.join('\n')).toMatch(/2026\/04\/22 13:21:55\.0(?:00|10|20)/)
  })
})
