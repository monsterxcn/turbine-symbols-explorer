import { useCallback, useEffect, useRef, useState } from 'react'
import type { SymbolsDoc } from '../types'
import type { SearchEntry } from '../lib/search'
import { aiConfigured, loadAiConfig, saveAiConfig, streamChat, type AiConfig } from '../lib/ai'
import { buildAiMessages } from '../lib/aiContext'
import { IconClose, IconSparkle, IconStop } from './icons'

/* ============ AI 配置弹窗 ============ */

interface ConfigProps {
  onClose: () => void
  /** 保存后回调（用于继续被打断的提问） */
  onSaved?: () => void
}

export function AiConfigDialog({ onClose, onSaved }: ConfigProps) {
  const [config, setConfig] = useState<AiConfig>(loadAiConfig)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (patch: Partial<AiConfig>) => setConfig((prev) => ({ ...prev, ...patch }))
  const save = () => {
    saveAiConfig({
      baseUrl: config.baseUrl.trim(),
      apiKey: config.apiKey.trim(),
      model: config.model.trim(),
    })
    onClose()
    onSaved?.()
  }

  return (
    <div
      className="modal-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal ai-config" role="dialog" aria-modal="true" aria-label="AI 问答配置">
        <div className="modal-head">
          <h2>
            AI 问答配置
            <span className="en">AI Settings</span>
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconClose />
          </button>
        </div>
        <div className="modal-body">
          <label className="ai-field">
            <span>API 地址 <small>OpenAI 兼容，如 https://api.example.com/v1</small></span>
            <input
              value={config.baseUrl}
              onChange={(e) => set({ baseUrl: e.target.value })}
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="ai-field">
            <span>API Key <small>仅保存在本浏览器 localStorage，不会上传</small></span>
            <input
              value={config.apiKey}
              onChange={(e) => set({ apiKey: e.target.value })}
              placeholder="sk-…"
              type="password"
              autoComplete="off"
            />
          </label>
          <label className="ai-field">
            <span>模型名 <small>如 deepseek-chat、qwen-plus、gpt-4o-mini</small></span>
            <input
              value={config.model}
              onChange={(e) => set({ model: e.target.value })}
              placeholder="model-name"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <p className="ai-config-note">
            请求由浏览器直接发起（本站无后端），接口需允许跨域（CORS）。每次提问会将检索到的
            symbols 逻辑与领域知识注入 prompt，模型只依据这些资料作答。
          </p>
          <div className="modal-actions">
            <button className="btn text" onClick={onClose}>取消</button>
            <button className="btn filled" onClick={save} disabled={!config.baseUrl.trim() || !config.model.trim()}>
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ============ AI 回答面板 ============ */

type AiStatus = 'running' | 'done' | 'stopped' | 'error' | 'unconfigured'

interface PanelProps {
  doc: SymbolsDoc
  index: SearchEntry[]
  question: string
  onClose: () => void
  onOpenConfig: () => void
}

export function AiAnswerPanel({ doc, index, question, onClose, onOpenConfig }: PanelProps) {
  const [status, setStatus] = useState<AiStatus>('running')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [entityLabels, setEntityLabels] = useState<string[]>([])
  const [contextText, setContextText] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const runSeqRef = useRef(0)

  const run = useCallback(async () => {
    abortRef.current?.abort()
    const seq = (runSeqRef.current += 1)
    const config = loadAiConfig()
    if (!aiConfigured(config)) {
      setStatus('unconfigured')
      return
    }
    setStatus('running')
    setAnswer('')
    setError('')

    const { messages, entityLabels: labels, contextText: context } = buildAiMessages(question, doc, index)
    setEntityLabels(labels)
    setContextText(context)

    const controller = new AbortController()
    abortRef.current = controller
    try {
      for await (const delta of streamChat(config, messages, controller.signal)) {
        if (runSeqRef.current !== seq) return
        setAnswer((prev) => prev + delta)
      }
      if (runSeqRef.current === seq) setStatus('done')
    } catch (err) {
      if (runSeqRef.current !== seq) return
      if (controller.signal.aborted) {
        setStatus('stopped')
      } else {
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      }
    }
  }, [question, doc, index])

  useEffect(() => {
    void run()
    return () => abortRef.current?.abort()
  }, [run])

  const stop = () => {
    abortRef.current?.abort()
    setStatus('stopped')
  }

  return (
    <section className="ai-panel" aria-live="polite">
      <div className="ai-panel-head">
        <span className="ai-panel-title">
          <IconSparkle size={16} />
          AI 解读
          <span className="en">AI Assistant</span>
        </span>
        <span className="ai-panel-actions">
          {status === 'running' && (
            <button className="btn text" onClick={stop}>
              <IconStop size={13} /> 停止
            </button>
          )}
          {(status === 'done' || status === 'stopped' || status === 'error') && (
            <button className="btn text" onClick={() => void run()}>重新回答</button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="关闭 AI 回答">
            <IconClose size={16} />
          </button>
        </span>
      </div>

      <div className="ai-question">{question}</div>

      {entityLabels.length > 0 && (
        <div className="ai-entities">
          已注入逻辑：
          {entityLabels.map((label) => (
            <code key={label}>{label}</code>
          ))}
        </div>
      )}

      {status === 'unconfigured' ? (
        <div className="ai-unconfigured">
          <p>尚未配置 AI 接口。填入 API 地址、Key 与模型名后即可提问。</p>
          <button className="btn filled" onClick={onOpenConfig}>去配置</button>
        </div>
      ) : (
        <>
          {answer && <div className="ai-answer">{answer}</div>}
          {status === 'running' && (
            <div className="ai-status">
              <span className="spinner-s" aria-hidden />
              {answer ? '生成中…' : '正在组装上下文并等待模型…'}
            </div>
          )}
          {status === 'stopped' && <div className="ai-status">已停止生成。</div>}
          {status === 'error' && (
            <div className="ai-error">
              请求失败：{error}
              <span>请检查 API 地址、Key、模型名，以及接口是否允许跨域（CORS）。</span>
            </div>
          )}
          {contextText && (
            <details className="ai-context">
              <summary>查看注入的上下文（{contextText.length} 字符）</summary>
              <pre>{contextText}</pre>
            </details>
          )}
        </>
      )}
    </section>
  )
}
