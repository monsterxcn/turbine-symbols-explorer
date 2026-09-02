/**
 * AI 问答基础设施：本地配置（localStorage）+ OpenAI 兼容接口的流式调用。
 * 请求由浏览器直接发起（无后端），要求所配置的接口允许跨域（CORS）。
 */

export interface AiConfig {
  /** OpenAI 兼容接口地址，如 https://api.example.com/v1（或完整 /chat/completions） */
  baseUrl: string
  apiKey: string
  model: string
  /** 用户是否明确允许向这个配置档案对应的外部接口发送问答上下文 */
  externalDataEnabled: boolean
}

/** 一条可切换的接口配置档案 */
export interface AiProfile extends AiConfig {
  id: string
  /** 只有新版授权界面保存的版本标记存在时，externalDataEnabled 才可生效 */
  externalDataConsentVersion: 1
}

export interface AiProfilesState {
  profiles: AiProfile[]
  /** 当前生效的档案 id */
  activeId: string
}

const PROFILES_KEY = 'pts.aiProfiles'
const LEGACY_KEY = 'pts.aiConfig'
const EXTERNAL_DATA_CONSENT_VERSION = 1 as const

export const genProfileId = (): string =>
  `p${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`

/** 读取全部配置档案；自动迁移旧的单配置存储 */
export function loadAiProfiles(): AiProfilesState {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiProfilesState>
      const storedProfiles = parsed.profiles ?? []
      const profiles = storedProfiles
        .filter((p): p is AiProfile => Boolean(p && typeof p.id === 'string'))
        .map((p) => ({
          id: p.id,
          baseUrl: p.baseUrl ?? '',
          apiKey: p.apiKey ?? '',
          model: p.model ?? '',
          // 旧档案没有授权版本，必须迁移为关闭；不能因碰巧存在同名布尔值而继承权限。
          externalDataEnabled:
            p.externalDataConsentVersion === EXTERNAL_DATA_CONSENT_VERSION &&
            p.externalDataEnabled === true,
          externalDataConsentVersion: EXTERNAL_DATA_CONSENT_VERSION,
        }))
      const activeId = profiles.some((p) => p.id === parsed.activeId)
        ? (parsed.activeId as string)
        : (profiles[0]?.id ?? '')
      const state = { profiles, activeId }
      if (storedProfiles.some((p) => p.externalDataConsentVersion !== EXTERNAL_DATA_CONSENT_VERSION)) {
        saveAiProfiles(state)
      }
      return state
    }
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy) {
      const c = JSON.parse(legacy) as Partial<AiConfig>
      if (c.baseUrl || c.model) {
        const profile: AiProfile = {
          id: genProfileId(),
          baseUrl: c.baseUrl ?? '',
          apiKey: c.apiKey ?? '',
          model: c.model ?? '',
          externalDataEnabled: false,
          externalDataConsentVersion: EXTERNAL_DATA_CONSENT_VERSION,
        }
        const state = { profiles: [profile], activeId: profile.id }
        localStorage.setItem(PROFILES_KEY, JSON.stringify(state))
        return state
      }
    }
  } catch {
    /* 配置损坏时按未配置处理 */
  }
  return { profiles: [], activeId: '' }
}

export function saveAiProfiles(state: AiProfilesState) {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(state))
  } catch {
    /* 隐私模式等场景仅本次会话生效 */
  }
}

/** 切换生效档案 */
export function setActiveAiProfile(id: string) {
  const state = loadAiProfiles()
  if (state.profiles.some((p) => p.id === id)) {
    state.activeId = id
    saveAiProfiles(state)
  }
}

/** 当前生效的接口配置（无档案时字段为空串） */
export function activeAiConfig(): AiConfig {
  const state = loadAiProfiles()
  const profile = state.profiles.find((p) => p.id === state.activeId)
  return profile
    ? {
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        model: profile.model,
        externalDataEnabled: profile.externalDataEnabled,
      }
    : { baseUrl: '', apiKey: '', model: '', externalDataEnabled: false }
}

export const aiConfigured = (config: AiConfig): boolean =>
  Boolean(config.baseUrl.trim() && config.model.trim())

export const aiExternalDataEnabled = (config: AiConfig): boolean =>
  config.externalDataEnabled === true

export const AI_EXTERNAL_DATA_DISABLED_MESSAGE =
  '尚未允许向当前 AI 接口发送诊断上下文；请求未发送。请在 AI 问答配置中查看数据范围并明确开启。'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** 规整接口地址：末尾自动补 /chat/completions */
export function chatEndpoint(baseUrl: string): string {
  let url = baseUrl.trim().replace(/\/+$/, '')
  if (!/\/chat\/completions$/.test(url)) url += '/chat/completions'
  return url
}

interface StreamChunk {
  choices?: Array<{
    delta?: { content?: string | null }
    message?: { content?: string | null }
  }>
}

/**
 * 流式对话。逐段产出增量文本；调用方可通过 AbortSignal 中断。
 * 兼容标准 OpenAI SSE（data: {...} / data: [DONE]）。
 */
export async function* streamChat(
  config: AiConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<string> {
  // 请求层独立把关，避免其他调用方绕过界面层的授权检查。
  if (!aiExternalDataEnabled(config)) {
    throw new Error(AI_EXTERNAL_DATA_DISABLED_MESSAGE)
  }
  const res = await fetch(chatEndpoint(config.baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.apiKey.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
    },
    body: JSON.stringify({
      model: config.model.trim(),
      messages,
      stream: true,
      temperature: 0.3,
    }),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`接口返回 HTTP ${res.status}${detail ? `：${detail.slice(0, 300)}` : ''}`)
  }
  if (!res.body) throw new Error('接口未返回响应体（可能不支持流式输出）')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (payload === '[DONE]') return
        try {
          const chunk = JSON.parse(payload) as StreamChunk
          const delta =
            chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? ''
          if (delta) yield delta
        } catch {
          /* 跳过跨包截断的不完整帧 */
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
