import { describe, expect, it } from 'vitest'
import { parseDeviceDefinition } from '../../src/lib/converter/devices'
import {
  FLT_HEADER_PROBE_BYTES,
  FltFormatError,
  formatAddress,
  parseFlt,
  parseFltFileName,
  readFltHeader,
} from '../../src/lib/converter/flt'
import { buildFlt, float32Bits, type FltSpec } from './fltBuilder'

/** 覆盖四种声明类型的最小 .dev；0x0105 故意不定义 */
const DEV = `
[device]
cycle=500

[var]
name=Ia
address=0x0100
type=signed
qbit=0
hint=A相电流
unit=A

[var]
name=Udc
address=0x0101
type=signed
qbit=4
unit=V

[var]
name=Freq
address=0x0102
type=float
qbit=0

[var]
name=Count
address=0x0103
type=unsigned
qbit=2

[var]
name=Run
address=0x0104
type=bit
qbit=3
hint=运行
`

const definition = parseDeviceDefinition(DEV, 'test.dev')

const SLOTS: Record<number, number[]> = {
  // signed、qbit 0：高 16 位为 0 时取 int16（v2.0 固件不做符号扩展），否则 int32
  0x0100: [0x0000ffff, 0xffffffff, 0x00010000],
  // signed、qbit > 0：一律取低 16 位 int16，再除以 2^4
  0x0101: [0x0000fff0, 0x00000020, 0xffff0010],
  0x0102: [float32Bits(1.5), float32Bits(-2.25), float32Bits(0)],
  // unsigned、qbit 2：uint32 / 4
  0x0103: [0xffffffff, 8, 0],
  // bit、qbit 3：取第 3 位
  0x0104: [0b1000, 0b0111, 0xffffffff],
  // 没有定义：按 uint32 原样
  0x0105: [0xffffffff, 1, 2],
}

const spec = (overrides: Partial<FltSpec> = {}): FltSpec => ({
  device: 'INU_V2.0',
  code: 0x0083,
  divider: 4,
  trigger: 2,
  addresses: Object.keys(SLOTS).map(Number),
  slots: Object.values(SLOTS),
  ...overrides,
})

const values = (array: Float64Array) => Array.from(array)

describe('parseFlt 头部', () => {
  it('读取设备 ID、时间、点数、分频、触发点与通道地址', () => {
    const record = parseFlt(buildFlt(spec()), definition, 'a.flt')
    expect(record.device).toBe('inu_v2.0')
    expect(record.side).toBe('inu')
    expect(record.revision).toBe('2.0')
    expect(record.formatMarker).toBe(16)
    expect(record.code).toBe(0x0083)
    expect(record.timestamp).toEqual({ year: 2026, month: 8, day: 28, hour: 16, minute: 54, second: 19 })
    expect(record.points).toBe(3)
    expect(record.sampleDivider).toBe(4)
    expect(record.channelCount).toBe(6)
    expect(record.addresses).toEqual([0x0100, 0x0101, 0x0102, 0x0103, 0x0104, 0x0105])
  })

  it('触发点取头部字段值本身（触发前的采样点数），不是“点数 − 字段值”', () => {
    expect(parseFlt(buildFlt(spec({ trigger: 1 })), definition).triggerIndex).toBe(1)
    expect(parseFlt(buildFlt(spec({ trigger: 3 })), definition).triggerIndex).toBe(3)
  })

  it('采样周期 = .dev 的 cycle（µs）× 分频，未声明 cycle 时按 500 µs', () => {
    expect(parseFlt(buildFlt(spec()), definition).samplePeriodMs).toBe(2)
    const fast = { ...definition, metadata: { cycle: '250' } }
    expect(parseFlt(buildFlt(spec()), fast).samplePeriodMs).toBe(1)
    expect(parseFlt(buildFlt(spec({ divider: 1 })), null).samplePeriodMs).toBe(0.5)
  })

  it('忽略采样区之后的尾部填充并记录其长度', () => {
    const record = parseFlt(buildFlt(spec({ trailing: 3200 })), definition)
    expect(record.trailingBytes).toBe(3200)
    expect(values(record.channels[0].samples)).toEqual([-1, -1, 65536])
  })

  it('readFltHeader 只需文件开头即可读出头部，给出文件大小时检查采样区是否完整', () => {
    const buffer = buildFlt(spec())
    const header = readFltHeader(buffer.slice(0, Math.min(buffer.byteLength, FLT_HEADER_PROBE_BYTES)), 'a.flt')
    expect(header.addresses).toHaveLength(6)
    expect(header.dataStart + 3 * 6 * 4).toBe(buffer.byteLength)
    expect(() => readFltHeader(buffer.slice(0, 120), 'a.flt', buffer.byteLength - 1)).toThrow(FltFormatError)
  })
})

describe('parseFlt 按 .dev 声明类型解码 4 字节槽', () => {
  const record = parseFlt(buildFlt(spec()), definition)
  const channel = (address: number) => record.channels.find((item) => item.address === address)!

  it('signed：Q 格式为 0 时高 16 位为 0 取 int16，否则 int32', () => {
    expect(values(channel(0x0100).raw)).toEqual([-1, -1, 65536])
    expect(values(channel(0x0100).samples)).toEqual([-1, -1, 65536])
  })

  it('signed：有 Q 格式时取低 16 位 int16 再除以 2^qbit', () => {
    expect(values(channel(0x0101).raw)).toEqual([-16, 32, 16])
    expect(values(channel(0x0101).samples)).toEqual([-1, 2, 1])
  })

  it('float：按 float32 读取，不做 Q 格式换算', () => {
    expect(values(channel(0x0102).samples)).toEqual([1.5, -2.25, 0])
  })

  it('unsigned：按 uint32 读取再除以 2^qbit', () => {
    expect(values(channel(0x0103).raw)).toEqual([4294967295, 8, 0])
    expect(values(channel(0x0103).samples)).toEqual([4294967295 / 4, 2, 0])
  })

  it('bit：取第 qbit 位，显示为开关量', () => {
    expect(values(channel(0x0104).samples)).toEqual([1, 0, 1])
    expect(channel(0x0104).kind).toBe('digital')
    expect(channel(0x0101).kind).toBe('analog')
  })

  it('没有定义的地址按 uint32 原样显示、以地址命名并列入 unmapped', () => {
    const unknown = channel(0x0105)
    expect(values(unknown.samples)).toEqual([4294967295, 1, 2])
    expect(unknown.label).toBe(formatAddress(0x0105))
    expect(unknown.declaredType).toBeUndefined()
    expect(record.unmapped).toEqual([0x0105])
  })

  it('通道名优先用中文说明，其次英文变量名', () => {
    expect(channel(0x0100).label).toBe('A相电流')
    expect(channel(0x0100).unit).toBe('A')
    expect(channel(0x0103).label).toBe('Count')
  })

  it('不提供 .dev 时所有通道按 uint32 原值显示，unmapped 为空', () => {
    const plain = parseFlt(buildFlt(spec()), null)
    expect(values(plain.channels[0].samples)).toEqual([0x0000ffff, 0xffffffff, 0x00010000])
    expect(plain.unmapped).toEqual([])
  })
})

describe('parseFlt 拒绝无法确定布局的文件', () => {
  const rejects = (buffer: ArrayBuffer) => expect(() => parseFlt(buffer, definition, 'bad.flt')).toThrow(FltFormatError)

  it('空文件', () => rejects(new ArrayBuffer(0)))
  it('格式标记不是 100', () => rejects(buildFlt(spec({ format: 101 }))))
  it('设备 ID 不合 <afe|inu>_v<x.y>', () => {
    rejects(buildFlt(spec({ device: 'pcs_v2.0' })))
    rejects(buildFlt(spec({ device: 'inu_2.0' })))
  })
  it('采样分频为 0', () => rejects(buildFlt(spec({ divider: 0 }))))
  it('录波时间无效', () => rejects(buildFlt(spec({ time: [2026, 2, 30, 0, 0, 0] }))))
  it('触发点超出采样点数', () => rejects(buildFlt(spec({ trigger: 4 }))))
  it('通道数为 0', () => rejects(buildFlt(spec({ addresses: [], slots: [], points: 3 }))))
  it('采样区不完整', () => {
    const buffer = buildFlt(spec())
    rejects(buffer.slice(0, buffer.byteLength - 4))
  })
  it('错误信息带文件名，原因放在 cause 里', () => {
    try {
      parseFlt(buildFlt(spec({ divider: 0 })), definition, 'BZ01.flt')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(FltFormatError)
      expect((error as Error).message).toContain('BZ01.flt')
      expect(String((error as Error).cause)).toContain('采样分频 0')
    }
  })
})

describe('parseFltFileName', () => {
  it('解析 SD 卡录波文件名中的风机号、设备号与故障代码', () => {
    expect(parseFltFileName('D:/sd/BZ01 3 2026-08-28#16#54#19 0X0001.flt')).toEqual({
      station: 'BZ01',
      deviceId: 3,
      code: 1,
    })
    expect(parseFltFileName('XZ04 2 2021-03-01#08#00#00 0x0083.FLT').code).toBe(0x0083)
  })

  it('不符合命名规则时返回空对象', () => {
    expect(parseFltFileName('record.flt')).toEqual({})
  })
})
