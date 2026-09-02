import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { QliCachePanel } from '../src/components/FastFoolsCache'
import { parseFastFoolsHistoryCsv, parseFastFoolsQliFile } from '../src/diagnostics/history'

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

describe('FastFools cache panel', () => {
  it('renders an ITEM_DF turbine cache as a dedicated turbine directory instead of a point definition', () => {
    const file = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'NAME,DESCRIPTION', '@ITEM_DF',
      '"STATIONS.COMMUNICATION.INS019","BZ19"',
    ].join('\n')), 'ITEM_DF_tb.qli')

    const html = renderToStaticMarkup(<QliCachePanel files={[file]} />)
    expect(html).toContain('缓存风机目录')
    expect(html).toContain('BZ19')
    expect(html).not.toContain('仅为点定义')
  })

  it('renders the evidence-grade point catalog with actual CSV exports ahead of cache-only evidence', () => {
    const definition = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'NAME,DESCRIPTION', '@ITEM_DF',
      '"INS001.UNIT.CI_WindSpeed1","风速1"',
      '"INS001.UNIT.CI_PitchMotorCurrentS1","变桨轴1电机电流"',
    ].join('\n')), 'ITEM_DF_all.qli')
    const cached = parseFastFoolsQliFile(bytes([
      '@FIELDS', 'ITEM_VALUE,SAMPLE_TIME,NAME', '@ITEM_HISTORY',
      '8,"11-07-2026 09:49:36","THE_1_SEC:INS001.UNIT.CI_WindSpeed1/11-JUL-26 09:49:36.000/Value"',
    ].join('\n')), 'ITEM_HISTORY.qli')
    const exported = parseFastFoolsHistoryCsv(bytes([
      '采样时间,INS001.UNIT.CI_PitchMotorCurrentS1(变桨轴1电机电流)',
      '2026-07-11 09:49:36,12',
      '2026-07-11 09:49:37,13',
    ].join('\n')), 'pitch.csv', 'BZ01/pitch.csv')

    const html = renderToStaticMarkup(<QliCachePanel files={[definition, cached]} historyFiles={[exported]} />)
    expect(html).toContain('点位能力目录')
    expect(html).toContain('本机实际 CSV 导出')
    expect(html).toContain('QLI 缓存有值')
    expect(html).toContain('BZ01/pitch.csv')
  })
})
