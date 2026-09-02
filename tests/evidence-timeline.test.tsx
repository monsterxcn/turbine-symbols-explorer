import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EvidenceTimeline } from '../src/components/EvidenceTimeline'
import type { UnifiedTimeline } from '../src/diagnostics/timeline'

describe('大案例时间线来源控件', () => {
  it('只渲染前 100 个来源控件并明确保留总数与筛选入口', () => {
    const timeline: UnifiedTimeline = {
      items: [],
      expandedEvidenceCount: 0,
      totalEvidenceCount: 150,
      sources: Array.from({ length: 150 }, (_, index) => ({
        id: `source-${index}`,
        name: `record-${index}.flt`,
        relativePath: `observer/record-${index}.flt`,
        kind: 'observer-fault' as const,
        itemCount: 1,
        expandedItemCount: 1,
        clockOffsetMs: 0,
        automaticOrderEligible: true,
        qualities: [],
      })),
      warnings: [],
      compactedMeasurements: [],
      excluded: { pitchRowsWithoutAbsoluteTime: 0 },
    }
    const html = renderToStaticMarkup(<EvidenceTimeline timeline={timeline} offsets={{}} onOffsetsChange={() => undefined} />)
    const sourceControls = html.match(/<div class="timeline-source-filter"[^>]*>(.*?)<\/div><details/s)?.[1] ?? ''

    expect((sourceControls.match(/<label/g) ?? [])).toHaveLength(100)
    expect(html).toContain('显示 100 / 150 · 总计 150')
    expect(html).toContain('筛选时间线来源控件')
    expect(html).toContain('仅渲染前 100 个匹配来源')
    expect(html).not.toContain('record-149.flt')
  })
})
