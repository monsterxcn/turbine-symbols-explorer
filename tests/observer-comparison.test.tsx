import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ObserverComparison } from '../src/components/ObserverComparison'
import type { ObserverFaultRecord } from '../src/diagnostics/observer'

function record(index: number): ObserverFaultRecord {
  return {
    fileName: `BZ19 ${index}.flt`,
    turbine: 'BZ19',
    header: {
      formatMarker: 100,
      deviceId: 'inu_v2.0',
      side: 'machine',
      faultCode: 0xdf,
      faultCodeHex: '0x00DF',
      timestamp: '2025-02-02T00:00:00',
      timestampDate: new Date(2025, 1, 2),
      sampleLength: 3,
      sampleDivisor: 1,
      samplePeriodMs: 0.5,
      postTriggerSamples: 1,
      triggerSampleIndex: 2,
      channelCount: 1,
      channelAddresses: [1],
      dataOffset: 100,
      expectedDataBytes: 12,
      trailingBytes: 0,
    },
    channels: [{
      index: 0,
      address: 1,
      addressHex: '0x0001',
      raw: Float64Array.from([index, index + 1, index + 2]),
      engineering: Float64Array.from([index, index + 1, index + 2]),
      qualities: [],
    }],
    qualities: [],
  }
}

describe('Observer 批量比较紧凑渲染', () => {
  it('超过 25 份录波时首屏只渲染一页，同时保留总数和分页信息', () => {
    const html = renderToStaticMarkup(<ObserverComparison records={Array.from({ length: 60 }, (_, index) => record(index))} />)
    const body = html.match(/<tbody>(.*?)<\/tbody>/)?.[1] ?? ''

    expect((body.match(/<tr>/g) ?? [])).toHaveLength(25)
    expect(html).toContain('inu_v2.0 · 机侧 · 60 份录波')
    expect(html).toContain('显示 1–25 / 60')
    expect(html).toContain('第 1 / 3 页')
    expect(html).toContain('BZ19 24.flt')
    expect(html).not.toContain('BZ19 25.flt')
  })
})
