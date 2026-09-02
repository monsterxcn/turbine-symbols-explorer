import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ObserverParseError,
  decodeObserverDefinition,
  observerDefinitionAppliedToRecord,
  observerFaultCsv,
  observerTimeMs,
  parseObserverDeviceDefinition,
  parseObserverFault,
  parseObserverFaultHeader,
  selectObserverDefinitions,
  selectObserverDefinitionForChannels,
} from '../src/diagnostics/observer'

function syntheticDefinition(id = 'inu_v2.0') {
  return parseObserverDeviceDefinition(`[device]\ncycle=500\n[var]\nname=voltage\naddress=0x1818\nhint=电压\nunit=V\nqbit=3\nmin=-32768\nmax=32767\ntype=signed\n[var]\nname=status\naddress=0x18C5\nhint=状态\nqbit=0\nmin=0\nmax=65535\ntype=unsigned\n`, `${id}.dev`)
}

function syntheticFault(options: { device?: string; sampleLength?: number; trailing?: number } = {}) {
  const device = options.device ?? 'inu_v2.0'
  const sampleLength = options.sampleLength ?? 3
  const deviceBytes = new TextEncoder().encode(device)
  const channelCount = 2
  const headerLength = 4 + deviceBytes.length + 1 + 2 + 4 + 24 + 20 + channelCount * 2
  const trailing = options.trailing ?? 0
  const bytes = new Uint8Array(headerLength + sampleLength * channelCount * 4 + trailing)
  const view = new DataView(bytes.buffer)
  let offset = 0
  view.setUint32(offset, 100, true); offset += 4
  bytes.set(deviceBytes, offset); offset += deviceBytes.length
  bytes[offset] = 0; offset += 1
  view.setUint16(offset, device.includes('v3.') ? 0x20 : 0x10, true); offset += 2
  view.setUint32(offset, 0x81, true); offset += 4
  for (const value of [2025, 9, 20, 21, 45, 27]) {
    view.setUint32(offset, value, true); offset += 4
  }
  view.setUint32(offset, sampleLength, true); offset += 4
  view.setUint32(offset, 2, true); offset += 4
  view.setUint32(offset, 1, true); offset += 4
  view.setUint32(offset, channelCount, true); offset += 4
  view.setUint32(offset, 0, true); offset += 4
  view.setUint16(offset, 0x1818, true); offset += 2
  view.setUint16(offset, 0x18c5, true); offset += 2
  for (const raw of [-8, 0, 16]) {
    view.setUint16(offset, raw & 0xffff, true); offset += 4
  }
  for (const raw of [1, 2, 3]) {
    view.setUint32(offset, raw, true); offset += 4
  }
  return bytes
}

describe('Observer 设备定义', () => {
  it('只把实际用于解码的设备定义关联到录波', () => {
    expect(observerDefinitionAppliedToRecord(
      { definitionFileName: 'case-a/devices/inu_v2.0.dev' },
      'case-a\\devices\\inu_v2.0.dev',
    )).toBe(true)
    expect(observerDefinitionAppliedToRecord(
      { definitionFileName: 'case-a/devices/inu_v2.0.dev' },
      'case-b/devices/inu_v2.0.dev',
    )).toBe(false)
    expect(observerDefinitionAppliedToRecord({}, 'case-a/devices/inu_v2.0.dev')).toBe(false)
  })

  it('解析通道、单位、qbit 和地址', () => {
    const definition = syntheticDefinition()
    expect(definition.id).toBe('inu_v2.0')
    expect(definition.cycleMicroseconds).toBe(500)
    expect(definition.byAddress.get(0x1818)).toMatchObject({
      name: 'voltage', unit: 'V', qbit: 3, type: 'signed',
    })
  })

  it('拒绝同地址的多个完整字定义，避免静默采用错误通道', () => {
    expect(() => parseObserverDeviceDefinition(
      '[var]\nname=a\naddress=0x1800\ntype=float\n[var]\nname=b\naddress=0x1800\ntype=float',
      'inu_v3.20.dev',
    )).toThrow(/多个完整字定义/)
  })

  it('同设备 ID 的相同定义可去重，不同内容则整组标为歧义', () => {
    const first = syntheticDefinition('inu_v2.0')
    const second = syntheticDefinition('inu_v2.0')
    const selected = selectObserverDefinitions([
      { definition: first, contentHash: 'same' },
      { definition: second, contentHash: 'same' },
    ])
    expect(selected.ambiguousIds.size).toBe(0)
    expect(selected.definitions.get('inu_v2.0')).toBe(first)

    const ambiguous = selectObserverDefinitions([
      { definition: first, contentHash: 'one' },
      { definition: second, contentHash: 'two' },
    ])
    expect(ambiguous.ambiguousIds).toEqual(new Set(['inu_v2.0']))
    expect(ambiguous.definitions.has('inu_v2.0')).toBe(false)
  })

  it('单一定义哈希不可用时仍可安全采用，多份同 ID 则保守拒绝', () => {
    const first = syntheticDefinition('inu_v2.0')
    const selected = selectObserverDefinitions([{ definition: first }])
    expect(selected.definitions.get('inu_v2.0')).toBe(first)
    expect(selected.ambiguousIds.size).toBe(0)

    const rejected = selectObserverDefinitions([
      { definition: first, contentHash: 'known' },
      { definition: syntheticDefinition('inu_v2.0') },
    ])
    expect(rejected.definitions.has('inu_v2.0')).toBe(false)
    expect(rejected.ambiguousIds).toEqual(new Set(['inu_v2.0']))
    expect(rejected.hashUnavailableIds).toEqual(new Set(['inu_v2.0']))
  })

  it('只比较录波实际地址，允许不同小版本在未使用地址上存在差异', () => {
    const first = syntheticDefinition()
    const second = parseObserverDeviceDefinition(
      '[device]\ncycle=500\n[var]\nname=voltage\naddress=0x1818\nhint=电压\nunit=V\nqbit=3\ntype=signed\n[var]\nname=status\naddress=0x18C5\nhint=状态\nqbit=0\ntype=unsigned\n[var]\nname=unused_v24\naddress=0x1900\nhint=未使用\nunit=A\nqbit=1\ntype=signed',
      'inu_v2.0.dev',
    )
    const selected = selectObserverDefinitionForChannels(
      [{ definition: first, contentHash: 'v231' }, { definition: second, contentHash: 'v241' }],
      'inu_v2.0',
      [0x1818, 0x18C5],
    )
    expect(selected.definition).toBe(first)
    expect(selected.reason).toBeUndefined()
  })

  it('录波实际地址定义冲突时拒绝自动换算', () => {
    const first = syntheticDefinition()
    const second = parseObserverDeviceDefinition(
      '[device]\ncycle=500\n[var]\nname=voltage_changed\naddress=0x1818\nhint=电压2\nunit=kV\nqbit=4\ntype=signed\n[var]\nname=status\naddress=0x18C5\nhint=状态\nqbit=0\ntype=unsigned',
      'inu_v2.0.dev',
    )
    const selected = selectObserverDefinitionForChannels(
      [{ definition: first }, { definition: second }], 'inu_v2.0', [0x1818, 0x18C5],
    )
    expect(selected.definition).toBeUndefined()
    expect(selected.reason).toContain('0x1818')
  })
})

describe('Observer .flt 解析', () => {
  it('解析文件头、触发位置和采样周期', () => {
    const header = parseObserverFaultHeader(syntheticFault({ trailing: 12 }))
    expect(header).toMatchObject({
      deviceId: 'inu_v2.0', side: 'machine', faultCode: 0x81,
      sampleLength: 3, channelCount: 2, samplePeriodMs: 1,
      postTriggerSamples: 1, triggerSampleIndex: 2, trailingBytes: 12,
    })
    expect(header.timestamp).toBe('2025-09-20T21:45:27')
  })

  it('使用 qbit 还原工程值并保留原始值', () => {
    const record = parseObserverFault(syntheticFault(), 'BZ21 2 test.flt', syntheticDefinition())
    expect(record.definitionFileName).toBe('inu_v2.0.dev')
    expect([...record.channels[0].raw]).toEqual([-8, 0, 16])
    expect([...record.channels[0].engineering]).toEqual([-1, 0, 2])
    expect([...record.channels[1].engineering]).toEqual([1, 2, 3])
    expect(observerTimeMs(record, 0)).toBe(-2)
    expect(observerTimeMs(record, 2)).toBe(0)
  })

  it('从文件夹导入路径的文件名而不是目录名提取风机号', () => {
    const record = parseObserverFault(
      syntheticFault(),
      '2025.09.19-BZ21送电后变频器故障/inu/BZ21 2 2025-09-20 21#45#27 0x0081.flt',
      syntheticDefinition(),
    )
    expect(record.turbine).toBe('BZ21')
  })

  it('拒绝错误设备定义', () => {
    const wrong = syntheticDefinition('afe_v2.0')
    expect(() => parseObserverFault(syntheticFault(), 'x.flt', wrong)).toThrowError(ObserverParseError)
    expect(() => parseObserverFault(syntheticFault(), 'x.flt', wrong)).toThrow(/拒绝错误换算/)
  })

  it.each([
    [new Uint8Array(), 'empty-file'],
    [syntheticFault().subarray(0, 20), 'truncated'],
    [new Uint8Array(100), 'unsupported-format'],
  ] as const)('损坏文件安全失败 %#', (bytes, code) => {
    try {
      parseObserverFaultHeader(bytes)
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(ObserverParseError)
      expect((error as ObserverParseError).code).toBe(code)
    }
  })

  it('导出带单位和相对触发时间的 CSV', () => {
    const csv = observerFaultCsv(parseObserverFault(syntheticFault(), 'x.flt', syntheticDefinition()))
    expect(csv).toContain('sample,time_ms,voltage,status')
    expect(csv).toContain(',V,')
    expect(csv).toContain('0,-2,-1,1')
  })
})

const realV2Flt = 'E:\\Monstx\\Desktop\\故障数据\\BZ21 2 2025-09-20 21#45#27 0x0081.flt'
const realV2Dev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.4.1（二期）\\devices\\inu_v2.0.dev'
const realV2Dev231 = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.3.1 b（三期）\\devices\\inu_v2.0.dev'
const realV3Flt = 'E:\\Monstx\\Desktop\\故障数据\\2026.04.09-HG03变频器功率比较\\HG03 2 2026-04-09#05#06#38 0X00E2.flt'
const realV3Dev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer20_V2.1Sishui（2024年HG06等陆续换型）\\devices\\inu_v3.20.dev'
const realAfeV2Flt = 'E:\\Monstx\\Desktop\\故障数据\\2025.02.02-BZ19变频器总故障0x00DF\\网侧\\BZ19 3 2022-09-15 14#00#22 0x000D.flt'
const realAfeV2LegacyFlt = 'E:\\Monstx\\Desktop\\故障数据\\2025.02.02-BZ19变频器总故障0x00DF\\网侧\\BZ19 3 2022-09-15 13#59#44 0x0028.flt'
const realAfeV2Dev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer V2.4.1（二期）\\devices\\afe_v2.0.dev'
const realAfeV3Flt = 'E:\\Monstx\\Desktop\\故障数据\\2026.04.09-HG03变频器功率比较\\HG03 3 2026-04-09#05#06#40 0X007D.flt'
const realAfeV3Dev = 'C:\\Users\\Monstx\\WPSDrive\\492232973\\WPS云盘\\检修资料\\变频器\\龙源-Observer变频器调试软件\\Observer20_V2.1Sishui（2024年HG06等陆续换型）\\devices\\afe_v3.20.dev'

describe.runIf(existsSync(realV2Flt) && existsSync(realV2Dev))('真实 Observer V2 黄金样本', () => {
  it('映射 12 个通道并按 qbit 还原首点', () => {
    const definition = parseObserverDeviceDefinition(
      decodeObserverDefinition(readFileSync(realV2Dev)), realV2Dev,
    )
    const record = parseObserverFault(readFileSync(realV2Flt), realV2Flt, definition)
    expect(record.header).toMatchObject({
      deviceId: 'inu_v2.0', faultCodeHex: '0x0081', sampleLength: 800,
      channelCount: 12, samplePeriodMs: 0.5, trailingBytes: 3200,
    })
    expect(record.channels.map((channel) => channel.definition?.name)).toEqual([
      'mpr_ugab', 'mpr_ugbc', 'mpr_isa', 'mpr_isb', 'mpr_iba', 'mpr_ibb',
      'mpr_ibc', 'mpr_udc', 'mpr_zhuansu', 'Converter_torque_ref', 'mpr_TempH', 'mpr_status',
    ])
    expect(record.channels[0].engineering[0]).toBe(-3)
    expect(record.channels[10].engineering[0]).toBe(25)
  })

  it.runIf(existsSync(realV2Dev231))('V2.3.1 与 V2.4.1 均可按实际录波地址解码', () => {
    const definitions = [realV2Dev, realV2Dev231].map((path) => ({
      definition: parseObserverDeviceDefinition(decodeObserverDefinition(readFileSync(path)), path),
      contentHash: path.endsWith('v2.0.dev') ? path : undefined,
    }))
    const header = parseObserverFaultHeader(readFileSync(realV2Flt))
    const selected = selectObserverDefinitionForChannels(definitions, header.deviceId, header.channelAddresses)
    expect(selected.definition).toBeDefined()
    const record = parseObserverFault(readFileSync(realV2Flt), realV2Flt, selected.definition)
    expect(record.channels.every((channel) => channel.definition)).toBe(true)
  })
})

describe.runIf(existsSync(realV3Flt) && existsSync(realV3Dev))('真实 Observer V3 黄金样本', () => {
  it('按 float/unsigned/bit 类型解析且无尾部填充', () => {
    const definition = parseObserverDeviceDefinition(
      decodeObserverDefinition(readFileSync(realV3Dev)), realV3Dev,
    )
    const record = parseObserverFault(readFileSync(realV3Flt), realV3Flt, definition)
    expect(record.header).toMatchObject({
      deviceId: 'inu_v3.20', faultCodeHex: '0x00E2', sampleLength: 1024,
      channelCount: 12, samplePeriodMs: 0.5, trailingBytes: 0,
    })
    expect(record.channels.slice(0, 6).map((channel) => channel.definition?.name)).toEqual([
      'mpr_ugab', 'mpr_ibc', 'mpr_ibb', 'mpr_iba', 'mpr_isa', 'mpr_udc',
    ])
    expect(record.channels[0].engineering[0]).toBeCloseTo(55.8519, 3)
    expect(record.channels[5].engineering[0]).toBeCloseTo(1056.569, 3)
    expect(record.channels[8].engineering[0]).toBe(1777)
    expect(record.channels[9].engineering[0]).toBe(16)
    expect(record.channels[10].definition?.name).toBe('IoinputFlagStru')
    expect(record.channels[10].engineering[0]).toBe(16378)
  })
})

describe.runIf(existsSync(realAfeV2Flt) && existsSync(realAfeV2Dev))('真实 Observer AFE V2 黄金样本', () => {
  it('解析网侧定点通道并忽略格式声明之外的尾部填充', () => {
    const definition = parseObserverDeviceDefinition(
      decodeObserverDefinition(readFileSync(realAfeV2Dev)), realAfeV2Dev,
    )
    const record = parseObserverFault(readFileSync(realAfeV2Flt), realAfeV2Flt, definition)
    expect(record.header).toMatchObject({
      deviceId: 'afe_v2.0', side: 'grid', faultCodeHex: '0x000D', sampleLength: 800,
      channelCount: 12, samplePeriodMs: 0.5, trailingBytes: 3200,
    })
    expect(record.channels.map((channel) => channel.definition?.name)).toEqual([
      'npr_uab', 'npr_ucb', 'npr_ia', 'npr_ib', 'npr_ic', 'npr_udc_sample',
      'npr_runstatus', 'npr_ibdp_ref', 'npr_ibqp_ref', 'npr_temphigh', 'npr_templow', 'UnloadCtrl',
    ])
    expect(record.channels.map((channel) => channel.definition?.unit)).toEqual([
      'V', 'V', 'A', 'A', 'A', 'V', '', 'A', 'A', '℃', '℃', '',
    ])
    expect(record.channels.map((channel) => channel.engineering[0])).toEqual([
      0, 0, -5, -1.75, -1.75, -5.125, 1, 0, 0, 31, 30, 0,
    ])
  })
})

describe.runIf(existsSync(realAfeV3Flt) && existsSync(realAfeV3Dev))('真实 Observer AFE V3 黄金样本', () => {
  it('按 V3 float/unsigned 定义解析网侧关键通道', () => {
    const definition = parseObserverDeviceDefinition(
      decodeObserverDefinition(readFileSync(realAfeV3Dev)), realAfeV3Dev,
    )
    const record = parseObserverFault(readFileSync(realAfeV3Flt), realAfeV3Flt, definition)
    expect(record.header).toMatchObject({
      deviceId: 'afe_v3.20', side: 'grid', faultCodeHex: '0x007D', sampleLength: 1024,
      channelCount: 12, samplePeriodMs: 0.5, trailingBytes: 0,
    })
    expect(record.channels.map((channel) => channel.definition?.name)).toEqual([
      'npr_uab', 'npr_ubc', 'npr_ia', 'npr_ib', 'npr_ic', 'npr_udc_sample',
      'npr_udc_set', 'npr_ibqp_ref', 'npr_ibdp', 'npr_ibqp', 'npr_runstatus', 'npr_PDPFaultIn',
    ])
    const first = record.channels.map((channel) => channel.engineering[0])
    expect(first[0]).toBeCloseTo(1004.754, 3)
    expect(first[1]).toBeCloseTo(-558.2282, 3)
    expect(first[2]).toBeCloseTo(0.6103516, 5)
    expect(first[3]).toBeCloseTo(0.3051758, 5)
    expect(first[4]).toBeCloseTo(-0.406901, 5)
    expect(first[5]).toBeCloseTo(1017.012, 3)
    expect(first[6]).toBe(1065)
    expect(first[7]).toBeCloseTo(-80.30624, 4)
    expect(first[8]).toBeCloseTo(0.1165002, 5)
    expect(first[9]).toBeCloseTo(0.6656539, 5)
    expect(first[10]).toBe(10)
    expect(first[11]).toBe(65535)
  })
})

describe.runIf(existsSync(realAfeV2LegacyFlt))('真实 Observer 旧式零地址样本', () => {
  it('采样分频和通道地址均为零时安全拒绝，不猜测旧格式时间轴', () => {
    try {
      parseObserverFaultHeader(readFileSync(realAfeV2LegacyFlt))
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(ObserverParseError)
      expect((error as ObserverParseError).code).toBe('unsupported-format')
      expect((error as ObserverParseError).message).toContain('采样分频 0')
    }
  })
})
