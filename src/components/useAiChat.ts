import { useCallback, useEffect, useRef, useState } from 'react'
import type { SymbolsDoc } from '../types'
import type { KnowledgeIndex } from '../lib/knowledge'
import { diagnosticCaseKey, type DiagnosticCaseSnapshot } from '../diagnostics/caseContext'
import {
  activeAiConfig,
  aiConfigured,
  aiExternalDataEnabled,
  streamChat,
  type ChatMessage,
} from '../lib/ai'
import { buildAiMessages } from '../lib/aiContext'
import { preloadDescriptionTranslations } from '../lib/descriptionTranslations'
import { buildSearchIndex } from '../lib/search'

export interface ChatAttachment {
  name: string
  text: string
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  attachmentName?: string
}

export type AiChatStatus = 'idle' | 'running' | 'error' | 'unconfigured' | 'external-disabled'

export interface AiChat {
  turns: ChatTurn[]
  status: AiChatStatus
  error: string
  entityLabels: string[]
  contextText: string
  active: boolean
  ask: (question: string, attachment?: ChatAttachment | null) => void
  stop: () => void
  reset: () => void
  retry: () => void
}

const withAttachment = (content: string, attachment?: ChatAttachment | null): string =>
  attachment
    ? `${content}\n\n【用户上传附件 ${attachment.name}（截取）】\n${attachment.text}`
    : content

interface PersistedChat {
  turns: ChatTurn[]
  history: ChatMessage[]
  entityLabels: string[]
  contextText: string
  caseKey: string
}

/** 会话按 symbols 文档和当前故障案例保存在内存中，切换案例时自动隔离。 */
const CHAT_STORE = new WeakMap<SymbolsDoc, PersistedChat>()

/** 多轮 AI 对话：首轮注入当前案例，后续追问沿用同一会话历史。 */
export function useAiChat(
  doc: SymbolsDoc,
  maintenanceKnowledge?: KnowledgeIndex | null,
  diagnosticCase?: DiagnosticCaseSnapshot | null,
): AiChat {
  const caseKey = diagnosticCaseKey(diagnosticCase)
  const persisted = CHAT_STORE.get(doc)
  const persistedForCase = persisted?.caseKey === caseKey ? persisted : undefined
  const [turns, setTurns] = useState<ChatTurn[]>(persistedForCase?.turns ?? [])
  const [status, setStatus] = useState<AiChatStatus>('idle')
  const [error, setError] = useState('')
  const [entityLabels, setEntityLabels] = useState<string[]>(persistedForCase?.entityLabels ?? [])
  const [contextText, setContextText] = useState(persistedForCase?.contextText ?? '')
  const historyRef = useRef<ChatMessage[]>(persistedForCase?.history ?? [])
  const abortRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)
  const askSequenceRef = useRef(0)
  const caseKeyRef = useRef(caseKey)

  const reset = useCallback(() => {
    askSequenceRef.current += 1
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

  const docRef = useRef(doc)
  useEffect(() => {
    if (docRef.current !== doc || caseKeyRef.current !== caseKey) {
      askSequenceRef.current += 1
      docRef.current = doc
      caseKeyRef.current = caseKey
      seqRef.current += 1
      abortRef.current?.abort()
      const next = CHAT_STORE.get(doc)
      const nextForCase = next?.caseKey === caseKey ? next : undefined
      historyRef.current = nextForCase?.history ?? []
      setTurns(nextForCase?.turns ?? [])
      setStatus('idle')
      setError('')
      setEntityLabels(nextForCase?.entityLabels ?? [])
      setContextText(nextForCase?.contextText ?? '')
    }
  }, [caseKey, doc])
  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (turns.length === 0) return
    CHAT_STORE.set(doc, {
      turns,
      history: historyRef.current,
      entityLabels,
      contextText,
      caseKey,
    })
  }, [caseKey, doc, turns, entityLabels, contextText, status])

  const runStream = useCallback(async () => {
    const config = activeAiConfig()
    if (!aiConfigured(config)) {
      setStatus('unconfigured')
      return
    }
    if (!aiExternalDataEnabled(config)) {
      setStatus('external-disabled')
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
      const config = activeAiConfig()
      if (!aiConfigured(config)) {
        setStatus('unconfigured')
        return
      }
      if (!aiExternalDataEnabled(config)) {
        setStatus('external-disabled')
        return
      }
      abortRef.current?.abort()
      const askSequence = ++askSequenceRef.current
      setStatus('running')
      void preloadDescriptionTranslations().then(() => {
        if (askSequenceRef.current !== askSequence) return
        const currentConfig = activeAiConfig()
        if (!aiConfigured(currentConfig)) {
          setStatus('unconfigured')
          return
        }
        if (!aiExternalDataEnabled(currentConfig)) {
          setStatus('external-disabled')
          return
        }
        if (historyRef.current.length === 0) {
          // The index cache is revision-aware, so this rebuild observes the loaded dictionary.
          const currentIndex = buildSearchIndex(doc)
          const built = buildAiMessages(trimmed || `请分析附件 ${attachment?.name ?? ''}`, doc, currentIndex, maintenanceKnowledge, diagnosticCase)
          const messages = [...built.messages]
          messages[messages.length - 1] = {
            ...messages[messages.length - 1],
            content: withAttachment(messages[messages.length - 1].content, attachment),
          }
          historyRef.current = messages
          setEntityLabels(built.entityLabels)
          setContextText(built.contextText)
        } else {
          historyRef.current = [
            ...historyRef.current,
            { role: 'user', content: withAttachment(trimmed || '（见附件）', attachment) },
          ]
        }
        setTurns((prev) => [
          ...prev,
          { role: 'user', content: trimmed || '（附件分析）', attachmentName: attachment?.name },
        ])
        void runStream()
      })
    },
    [diagnosticCase, doc, maintenanceKnowledge, runStream],
  )

  const stop = useCallback(() => {
    askSequenceRef.current += 1
    abortRef.current?.abort()
    // The dictionary may still be loading before a stream controller exists.
    // Clear the running state in that window as well.
    setStatus('idle')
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
    active: turns.length > 0 || status === 'unconfigured' || status === 'external-disabled',
    ask,
    stop,
    reset,
    retry,
  }
}
