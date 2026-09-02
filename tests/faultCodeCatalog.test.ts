import { describe, expect, it } from 'vitest'
import { lookupObserverFaultCode, normalizeFaultCode } from '../src/diagnostics/faultCodeCatalog'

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

  it('规范化十六进制与十进制输入', () => {
    expect(normalizeFaultCode('0x0081')).toBe(129)
    expect(normalizeFaultCode('129')).toBe(129)
    expect(normalizeFaultCode('not-a-code')).toBeUndefined()
  })
})
