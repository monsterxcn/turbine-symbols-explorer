/**
 * AI 问答基础设施：本地配置（localStorage）+ OpenAI 兼容接口的流式调用。
 * 请求由浏览器直接发起（无后端），要求所配置的接口允许跨域（CORS）。
 */

export interface AiConfig {
  /** OpenAI 兼容接口地址，如 https://api.example.com/v1（或完整 /chat/completions） */
  baseUrl: string
  apiKey: string
  model: string
}

const STORAGE_KEY = 'pts.aiConfig'

export function loadAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiConfig>
      return {
        baseUrl: parsed.baseUrl ?? '',
        apiKey: parsed.apiKey ?? '',
        model: parsed.model ?? '',
      }
    }
  } catch {
    /* 配置损坏时按未配置处理 */
  }
  return { baseUrl: '', apiKey: '', model: '' }
}

export function saveAiConfig(config: AiConfig) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
}

export const aiConfigured = (config: AiConfig): boolean =>
  Boolean(config.baseUrl.trim() && config.model.trim())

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
