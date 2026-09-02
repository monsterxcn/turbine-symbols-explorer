import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NAV_ITEMS } from '../src/lib/navigation'
import { parseHash } from '../src/lib/router'

describe('application navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { location: { hash: '' } })
    window.location.hash = ''
  })

  it('exposes each root workspace exactly once', () => {
    expect(NAV_ITEMS.map((item) => item.path)).toEqual([
      'diagnostics', 'states', 'alarms', 'params', 'search', 'about',
    ])
  })

  it('accepts every workspace route and safely falls back for unknown paths', () => {
    for (const item of NAV_ITEMS) {
      window.location.hash = `#/${item.path}/detail`
      expect(parseHash()).toEqual({ page: item.path, segs: ['detail'] })
    }

    window.location.hash = '#/not-a-workspace/detail'
    expect(parseHash()).toEqual({ page: 'states', segs: ['detail'] })
  })
})
