import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AiChatPanel, AiConfigDialog } from '../src/components/AiAssistant'
import type { AiChat } from '../src/components/useAiChat'
import {
  activeAiConfig,
  loadAiProfiles,
  saveAiProfiles,
  streamChat,
  type AiConfig,
} from '../src/lib/ai'
import type { SymbolsDoc } from '../src/types'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return [...this.values.keys()][index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(key, String(value)) }
}

const configured = (externalDataEnabled: boolean): AiConfig => ({
  baseUrl: 'https://invalid.example/v1',
  apiKey: 'test-key',
  model: 'test-model',
  externalDataEnabled,
})

describe('AI external-data authorization', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemoryStorage())
    vi.unstubAllGlobals()
    vi.stubGlobal('localStorage', new MemoryStorage())
  })

  it('migrates an existing profile without an authorization field to disabled', () => {
    localStorage.setItem('pts.aiProfiles', JSON.stringify({
      profiles: [{
        id: 'old-profile', baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'model',
        externalDataEnabled: true,
      }],
      activeId: 'old-profile',
    }))

    const state = loadAiProfiles()
    expect(state.profiles[0].externalDataEnabled).toBe(false)
    expect(state.profiles[0].externalDataConsentVersion).toBe(1)
    expect(activeAiConfig().externalDataEnabled).toBe(false)
    expect(JSON.parse(localStorage.getItem('pts.aiProfiles') ?? '{}').profiles[0]).toMatchObject({
      externalDataEnabled: false,
      externalDataConsentVersion: 1,
    })
  })

  it('never treats a legacy single-config permission value as authorization', () => {
    localStorage.setItem('pts.aiConfig', JSON.stringify({
      baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'model', externalDataEnabled: true,
    }))

    const state = loadAiProfiles()
    expect(state.profiles).toHaveLength(1)
    expect(state.profiles[0].externalDataEnabled).toBe(false)
  })

  it('persists an explicit per-profile authorization and keeps new profiles default-off', () => {
    saveAiProfiles({
      profiles: [{ id: 'allowed', ...configured(true), externalDataConsentVersion: 1 }],
      activeId: 'allowed',
    })
    expect(loadAiProfiles().profiles[0].externalDataEnabled).toBe(true)

    localStorage.clear()
    const html = renderToStaticMarkup(<AiConfigDialog onClose={() => undefined} />)
    expect(html).toContain('允许向此档案配置的外部 AI 接口发送诊断上下文')
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/)
  })

  it('rejects at the request boundary before fetch when authorization is off', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const generator = streamChat(
      configured(false),
      [{ role: 'user', content: '本内容不得发出' }],
      new AbortController().signal,
    )

    await expect(generator.next()).rejects.toThrow('请求未发送')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('shows configured-but-disabled as a separate state and says no request was sent', () => {
    const chat: AiChat = {
      turns: [],
      status: 'external-disabled',
      error: '',
      entityLabels: [],
      contextText: '',
      active: true,
      ask: () => undefined,
      stop: () => undefined,
      reset: () => undefined,
      retry: () => undefined,
    }
    const html = renderToStaticMarkup(
      <AiChatPanel
        doc={{} as SymbolsDoc}
        chat={chat}
        onClose={() => undefined}
        onOpenConfig={() => undefined}
      />,
    )

    expect(html).toContain('当前 AI 接口已配置')
    expect(html).toContain('本次请求未发送')
    expect(html).toContain('查看并授权')
    expect(html).not.toContain('尚未配置 AI 接口')
  })
})
