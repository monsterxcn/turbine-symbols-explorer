import { describe, expect, it } from 'vitest'
import type {
  BachmannAlarmFile,
  BachmannNumericFile,
  BachmannStateFile,
} from '../src/diagnostics/bachmann'
import { auditBachmannCase, bachmannLogNameTimestamp } from '../src/diagnostics/bachmannCase'
import type { BachmannWorkerResult } from '../src/diagnostics/workerProtocol'

function emptyResult(): BachmannWorkerResult {
  return { alarms: [], states: [], pitch: [], trip: [], stats: [], parsedPaths: [], symbolsPathByLogPath: {}, errors: [] }
}

describe('巴赫曼案例文件边界审计', () => {
  it('从日志名读取控制器记录时间，而不把文件修改时间当作日志时间', () => {
    expect(bachmannLogNameTimestamp('case/Alarm_2025-06-05-13-54-30_57.bin')).toMatchObject({
      year: 2025,
      milliseconds: Date.UTC(2025, 5, 5, 13, 54, 30),
    })
    expect(bachmannLogNameTimestamp('Alarm_not-a-date.bin')).toBeUndefined()
  })

  it('发现混合年份与导出目录日期不一致，不静默合并', () => {
    const paths = [
      '2026-04-23 12-56-28 HG03/Alarm_2025-06-05-13-54-30_57.bin',
      '2026-04-23 12-56-28 HG03/Alarm_2026-04-22-13-21-55_3.bin',
    ]
    const warnings = auditBachmannCase(paths, emptyResult())
    expect(warnings.find((warning) => warning.code === 'mixed-years')).toMatchObject({ severity: 'error' })
    expect(warnings.find((warning) => warning.code === 'folder-date-mismatch')?.sourceFiles).toEqual([paths[0]])
  })

  it('发现多个各自带 symbols 的记录目录，不把目录间日志当成一个案例', () => {
    const paths = [
      'case-a/symbols.xml',
      'case-a/Alarm_2026-04-22-13-21-55_3.bin',
      'case-b/symbols.xml',
      'case-b/Alarm_2026-04-22-13-22-10_4.bin',
    ]
    expect(auditBachmannCase(paths, emptyResult())).toContainEqual(expect.objectContaining({
      code: 'multiple-case-directories',
      severity: 'error',
      sourceFiles: [paths[1], paths[3]],
    }))
  })

  it('报告同类文件时间重叠与文件内部时钟回退', () => {
    const alarm = (sourceFile: string, times: number[], conflict = false): BachmannAlarmFile => ({
      sourceFile,
      channelsVersion: 1,
      trailingBytes: 0,
      qualities: conflict ? [{ code: 'time-conflict', severity: 'warning', message: 'backwards' }] : [],
      records: times.map((time, index) => ({
        sourceFile, byteOffset: 4 + index * 16, rawIndex: 1, alarmIndex: 1, raised: true,
        unixLikeSeconds: Math.floor(time / 1000), cycleOffset: 0,
        controllerLocalTimestamp: new Date(time).toISOString().slice(0, 23),
        controllerLocalMilliseconds: time,
        definition: { index: 1, name: 'A_Test', displayName: 'Test', description: '', level: 'RW', reset: 'MR', category: 'Fault' },
        sequenceRole: index ? 'subsequent' : 'first-raised',
      })),
    })
    const result = emptyResult()
    result.alarms = [
      alarm('a.bin', [1_000, 3_000]),
      alarm('b.bin', [2_000, 4_000]),
      alarm('clock-reversed.bin', [6_000, 5_000], true),
    ]
    const warnings = auditBachmannCase([], result)
    expect(warnings.map((warning) => warning.code)).toEqual(['overlap', 'clock-reversal'])
    expect(warnings[0].sourceFiles).toEqual(['a.bin', 'b.bin'])
    expect(warnings[1].sourceFiles).toEqual(['clock-reversed.bin'])
  })

  it('不会把 Pitch 文件名时间冒充为逐行精确时间并据此报告重叠', () => {
    const pitch = (sourceFile: string, duration: number): BachmannNumericFile => ({
      kind: 'pitch', sourceFile, channelsVersion: 1, channels: [], rowBytes: 8,
      controllerCycleSeconds: 0.01,
      trailingBytes: 0, qualities: [],
      records: [0, duration].map((relativeTime, rowIndex) => ({
        sourceFile, byteOffset: 4 + rowIndex * 8, rowIndex,
        values: new Float64Array(), originalTime: relativeTime, relativeTime,
      })),
    })
    const result = emptyResult()
    result.pitch = [
      pitch('Pitch_2025-06-06-12-37-12_1.bin', 3_000),
      pitch('Pitch_2025-06-06-12-37-14_2.bin', 2_000),
    ]
    expect(auditBachmannCase([], result).map((warning) => warning.code)).toEqual([])
  })
})

// These imports intentionally assert that all parser result variants accepted by the audit stay structural.
void (undefined as BachmannStateFile | BachmannNumericFile | undefined)
