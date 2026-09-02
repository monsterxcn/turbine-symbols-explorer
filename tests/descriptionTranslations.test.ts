import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  descriptionTranslationSnapshot,
  findDescriptionTranslation,
  preloadDescriptionTranslations,
} from '../src/lib/descriptionTranslations'

describe('本地 Description 译典', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('从独立本地资源加载译文，并缓存后续读取', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ 'Known description': '已核实译文' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await preloadDescriptionTranslations()
    await preloadDescriptionTranslations()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(descriptionTranslationSnapshot().status).toBe('ready')
    expect(descriptionTranslationSnapshot().revision).toBeGreaterThan(0)
    expect(findDescriptionTranslation('Known description')).toBe('已核实译文')
    expect(findDescriptionTranslation('Unknown description')).toBe('')
  })
})
