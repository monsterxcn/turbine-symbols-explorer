import { useCallback, useEffect, useRef, useState } from 'react'
import type { SymbolsDoc } from '../types'
import type { SearchEntry } from './search'
import { activeAiConfig, aiConfigured, streamChat, type ChatMessage } from './ai'
import { buildAiMessages, buildFollowUpMessage } from './aiContext'

/* 多轮 AI 对话状态（与对话面板组件分离，便于 Fast Refresh） */

export interface ChatAttachment {
  name: string
  text: string
  /** upload：用户上传的文件；diagnosis：检修工具交来的诊断资料（lib/diagnosis.ts） */
  kind?: 'upload' | 'diagnosis'
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  attachmentName?: string
}

export type AiChatStatus = 'idle' | 'running' | 'error' | 'unconfigured'

export interface AiChat {
  turns: ChatTurn[]
  status: AiChatStatus
  error: string
  entityLabels: string[]
  contextText: string
  /** 对话进行中（搜索页据此切换 AI 模式） */
  active: boolean
  ask: (question: string, attachment?: ChatAttachment | null) => void
  stop: () => void
  reset: () => void
  retry: () => void
}

const withAttachment = (content: string, attachment?: ChatAttachment | null): string =>
  attachment
    ? attachment.kind === 'diagnosis'
      ? `${content}\n\n【检修工具提供的诊断资料：${attachment.name}】\n${attachment.text}`
      : `${content}\n\n【用户上传附件 ${attachment.name}（截取）】\n${attachment.text}`
    : content

interface PersistedChat {
  turns: ChatTurn[]
  history: ChatMessage[]
  entityLabels: string[]
  contextText: string
}

/** 会话按 symbols 文档持久化：切换页面后回到搜索页对话仍在（刷新页面清空） */
const CHAT_STORE = new WeakMap<SymbolsDoc, PersistedChat>()

/** 多轮 AI 对话：首轮注入 RAG 上下文，追问沿用同一会话历史并增量补充新涉及实体的逻辑 */
export function useAiChat(doc: SymbolsDoc, index: SearchEntry[]): AiChat {
  const persisted = CHAT_STORE.get(doc)
  const [turns, setTurns] = useState<ChatTurn[]>(persisted?.turns ?? [])
  const [status, setStatus] = useState<AiChatStatus>('idle')
  const [error, setError] = useState('')
  const [entityLabels, setEntityLabels] = useState<string[]>(persisted?.entityLabels ?? [])
  const [contextText, setContextText] = useState(persisted?.contextText ?? '')
  const historyRef = useRef<ChatMessage[]>(persisted?.history ?? [])
  const abortRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)

  const reset = useCallback(() => {
    seqRef.current += 1
    abortRef.current?.abort()
    CHAT_STORE.delete(docRef.current)
    historyRef.current = []
    setTurns([])
    setStatus('idle')
    setError('')
    setEntityLabels([])
    setContextText('')
  }, [])

  // 数据源切换时加载对应文档的会话；卸载时中断流（已生成部分保留展示）
  const docRef = useRef(doc)
  useEffect(() => {
    if (docRef.current !== doc) {
      docRef.current = doc
      seqRef.current += 1
      abortRef.current?.abort()
      const next = CHAT_STORE.get(doc)
      historyRef.current = next?.history ?? []
      setTurns(next?.turns ?? [])
      setStatus('idle')
      setError('')
      setEntityLabels(next?.entityLabels ?? [])
      setContextText(next?.contextText ?? '')
    }
  }, [doc])
  useEffect(() => () => abortRef.current?.abort(), [])

  // 持久化会话（turns/labels/context 变化或流结束时）
  useEffect(() => {
    if (turns.length === 0) return
    CHAT_STORE.set(doc, {
      turns,
      history: historyRef.current,
      entityLabels,
      contextText,
    })
  }, [doc, turns, entityLabels, contextText, status])

  const runStream = useCallback(async () => {
    const config = activeAiConfig()
    if (!aiConfigured(config)) {
      setStatus('unconfigured')
      return
    }
    const seq = (seqRef.current += 1)
    setStatus('running')
    setError('')
    setTurns((prev) => [...prev, { role: 'assistant', content: '' }])
    const controller = new AbortController()
    abortRef.current = controller
    let acc = ''
    try {
      for await (const delta of streamChat(config, historyRef.current, controller.signal)) {
        if (seqRef.current !== seq) return
        acc += delta
        setTurns((prev) => {
          const next = [...prev]
          next[next.length - 1] = { role: 'assistant', content: acc }
          return next
        })
      }
      if (seqRef.current !== seq) return
      historyRef.current = [...historyRef.current, { role: 'assistant', content: acc }]
      setStatus('idle')
    } catch (err) {
      if (seqRef.current !== seq) return
      if (controller.signal.aborted) {
        if (acc) historyRef.current = [...historyRef.current, { role: 'assistant', content: acc }]
        setTurns((prev) =>
          prev[prev.length - 1]?.role === 'assistant' && !prev[prev.length - 1].content
            ? prev.slice(0, -1)
            : prev,
        )
        setStatus('idle')
      } else {
        setTurns((prev) =>
          prev[prev.length - 1]?.role === 'assistant' && !prev[prev.length - 1].content
            ? prev.slice(0, -1)
            : prev,
        )
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      }
    }
  }, [])

  const ask = useCallback(
    (question: string, attachment?: ChatAttachment | null) => {
      const trimmed = question.trim()
      if (!trimmed && !attachment) return
      if (!aiConfigured(activeAiConfig())) {
        setStatus('unconfigured')
        return
      }
      abortRef.current?.abort()
      if (historyRef.current.length === 0) {
        const built = buildAiMessages(trimmed || `请分析附件 ${attachment?.name ?? ''}`, doc, index)
        const messages = [...built.messages]
        messages[messages.length - 1] = {
          ...messages[messages.length - 1],
          content: withAttachment(messages[messages.length - 1].content, attachment),
        }
        historyRef.current = messages
        setEntityLabels(built.entityLabels)
        setContextText(built.contextText)
      } else {
        // 追问：补充本轮新涉及、此前未注入的实体逻辑与专项经验
        const followUp = trimmed
          ? buildFollowUpMessage(trimmed, doc, index, entityLabels, contextText)
          : null
        historyRef.current = [
          ...historyRef.current,
          { role: 'user', content: withAttachment(followUp?.content || '（见附件）', attachment) },
        ]
        if (followUp?.newLabels.length) setEntityLabels([...entityLabels, ...followUp.newLabels])
        if (followUp?.supplement) {
          const excerpt = trimmed.length > 30 ? `${trimmed.slice(0, 30)}…` : trimmed
          setContextText(`${contextText}\n\n—— 追问补充（${excerpt}）——\n${followUp.supplement}`)
        }
      }
      setTurns((prev) => [
        ...prev,
        { role: 'user', content: trimmed || '（附件分析）', attachmentName: attachment?.name },
      ])
      void runStream()
    },
    [doc, index, runStream, entityLabels, contextText],
  )

  const stop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const retry = useCallback(() => {
    if (historyRef.current.length === 0) return
    if (historyRef.current[historyRef.current.length - 1]?.role === 'assistant') {
      historyRef.current = historyRef.current.slice(0, -1)
    }
    setTurns((prev) => (prev[prev.length - 1]?.role === 'assistant' ? prev.slice(0, -1) : prev))
    void runStream()
  }, [runStream])

  return {
    turns,
    status,
    error,
    entityLabels,
    contextText,
    active: turns.length > 0 || status === 'unconfigured',
    ask,
    stop,
    reset,
    retry,
  }
}
