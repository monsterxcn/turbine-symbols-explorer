import { describe, expect, it } from 'vitest'
import { lookupObserverFaultCode, lookupObserverFaultCodeForProfile, normalizeFaultCode } from '../src/diagnostics/faultCodeCatalog'

describe('龙源变流器故障码目录', () => {
  it('按机侧录波代码查到 0x0081 的手册释义和出处', () => {
    const entry = lookupObserverFaultCode(0x81, 'machine')
    expect(entry).toMatchObject({
      hex: '0x0081', decimal: 129, side: 'machine', name: '网侧故障',
      source: '变频器/龙源-国电龙源电气三代2.0MW变流器使用说明书.pdf',
      locator: '第 75 页，表 8.2',
    })
    expect(entry?.troubleshooting).toContain('网侧')
  })

  it('按侧别区分同一数值的不同故障代码', () => {
    expect(lookupObserverFaultCode(0x51, 'grid')?.name).toBe('直流母线过压')
    expect(lookupObserverFaultCode(0x51, 'machine')).toBeUndefined()
  })

  it('按现场档案切换同一代码的名称、建议和手册来源', () => {
    const gen3 = lookupObserverFaultCodeForProfile(0x03, 'grid', 'longyuan-gen3-v231')
    const retrofit = lookupObserverFaultCodeForProfile(0x03, 'grid', 'longyuan-retrofit-v241')
    const newer = lookupObserverFaultCodeForProfile(0x03, 'grid', 'longyuan-new-v320')
    expect(gen3).toMatchObject({ name: '630A 快熔回路故障', profileId: 'longyuan-gen3-v231' })
    expect(retrofit).toMatchObject({ name: '网侧主回路熔丝故障', profileId: 'longyuan-retrofit-v241' })
    expect(newer).toMatchObject({ name: '网侧 500A 快熔断开', profileId: 'longyuan-new-v320' })
    expect(gen3?.source).toContain('2.0MW变流器故障排查手册V1.0')
    expect(retrofit?.source).toContain('2.1MW双馈变流器改造后')
    expect(newer?.source).toContain('故障排查手册V3.0')
  })

  it('未选择档案时不套用任何版本化手册', () => {
    expect(lookupObserverFaultCodeForProfile(0x81, 'machine', undefined)).toBeUndefined()
  })

  it('规范化十六进制与十进制输入', () => {
    expect(normalizeFaultCode('0x0081')).toBe(129)
    expect(normalizeFaultCode('129')).toBe(129)
    expect(normalizeFaultCode('not-a-code')).toBeUndefined()
  })
})
