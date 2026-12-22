import { describe, expect, it } from 'vitest'
import {
  definitionsByAddress,
  differingAddresses,
  parseDeviceDefinition,
  type DeviceDefinition,
  type DeviceItem,
} from '../../src/lib/converter/devices'
import { profilesFor } from '../../src/lib/converter/faultCodes'

const item = (address: number, name: string, type = 'signed', qbit = 0, extra: Partial<DeviceItem> = {}): DeviceItem => ({
  section: 'var',
  name,
  address,
  type,
  qbit,
  ...extra,
})

const define = (...items: DeviceItem[]): DeviceDefinition => ({ metadata: {}, items })

describe('parseDeviceDefinition', () => {
  it('解析 [device] 元数据与 [par] / [var] 条目，地址支持十六进制与十进制', () => {
    const definition = parseDeviceDefinition(
      `; 注释
[device]
cycle=500

[par]
name=Kp
address=4096
type=signed
qbit=12
min=-1.5
max=2

[var]
name=Run
address=0x0104
type=BIT
qbit=3
`,
      'a.dev',
    )
    expect(definition.metadata).toEqual({ cycle: '500' })
    expect(definition.items).toEqual([
      { section: 'par', name: 'Kp', address: 4096, type: 'signed', qbit: 12, min: -1.5, max: 2 },
      { section: 'var', name: 'Run', address: 0x0104, type: 'bit', qbit: 3 },
    ])
  })

  it('缺少必填字段、数值无效或没有条目时报错', () => {
    expect(() => parseDeviceDefinition('[var]\nname=A\naddress=1\ntype=signed\n', 'a.dev')).toThrow(/缺少字段 qbit/)
    expect(() => parseDeviceDefinition('[var]\nname=A\naddress=0xZZ\ntype=signed\nqbit=0\n', 'a.dev')).toThrow(/数值无效/)
    expect(() => parseDeviceDefinition('[device]\ncycle=500\n', 'a.dev')).toThrow(/缺少参数或变量定义/)
  })
})

describe('definitionsByAddress', () => {
  it('某地址只有一个字定义时用它，同地址的 bit 别名不影响', () => {
    const word = item(0x10, 'Status', 'unsigned')
    const index = definitionsByAddress(define(word, item(0x10, 'Run', 'bit', 0), item(0x10, 'Fault', 'bit', 1)))
    expect(index.get(0x10)).toBe(word)
  })

  it('没有字定义、只有一个 bit 定义时映射该 bit', () => {
    const bit = item(0x20, 'Run', 'bit', 3)
    expect(definitionsByAddress(define(bit)).get(0x20)).toBe(bit)
  })

  it('多个字定义或多个 bit 别名无法唯一确定，不映射', () => {
    const index = definitionsByAddress(
      define(item(0x30, 'A'), item(0x30, 'B', 'float'), item(0x40, 'Run', 'bit', 0), item(0x40, 'Fault', 'bit', 1)),
    )
    expect(index.has(0x30)).toBe(false)
    expect(index.has(0x40)).toBe(false)
  })

  it('没有定义时返回空索引', () => {
    expect(definitionsByAddress(null).size).toBe(0)
  })
})

describe('differingAddresses', () => {
  const a = definitionsByAddress(define(item(1, 'Ia', 'signed', 0), item(2, 'Udc', 'signed', 4), item(3, 'Freq', 'float')))
  const b = definitionsByAddress(define(item(1, 'Ia', 'signed', 0), item(2, 'Udc', 'signed', 5)))

  it('列出两份 .dev 在录波地址上定义不一致或一方未定义的地址', () => {
    expect(differingAddresses([a, b], [1, 2, 3])).toEqual([2, 3])
  })

  it('地址 0 不参与比较，重复地址只列一次', () => {
    expect(differingAddresses([a, b], [0, 2, 2])).toEqual([2])
  })

  it('只有一份定义时没有分歧', () => {
    expect(differingAddresses([a], [1, 2, 3])).toEqual([])
  })
})

describe('profilesFor', () => {
  const keys = (device: string) => profilesFor(device).map((profile) => profile.key)

  it('v2.0 同时属于二期技改与三期两种型号，需要人工选择', () => {
    expect(keys('afe_v2.0')).toEqual(['phase2-2mw', 'phase3-2mw'])
    expect(keys('INU_V2.0')).toEqual(['phase2-2mw', 'phase3-2mw'])
  })

  it('v3.15、v3.20 各对应一种型号', () => {
    expect(keys('inu_v3.15')).toEqual(['phase3-15mw'])
    expect(keys('afe_v3.20')).toEqual(['sishui-2mw'])
  })

  it('不认识的设备 ID 或修订号返回空列表', () => {
    expect(keys('inu_v9.9')).toEqual([])
    expect(keys('pcs_v2.0')).toEqual([])
  })
})
