import { useEffect, useState } from 'react'
import type { SymbolsDoc } from '../types'
import {
  genProfileId,
  loadAiProfiles,
  saveAiProfiles,
  type AiProfile,
} from '../lib/ai'
import { Markdown } from './Markdown'
import { IconClose, IconSparkle, IconStop } from './icons'
import type { AiChat } from './useAiChat'

/* ============ AI 配置弹窗 ============ */

interface ConfigProps {
  onClose: () => void
  /** 保存后回调（如刷新展示、继续被打断的提问） */
  onSaved?: () => void
}

const emptyProfile = (): AiProfile => ({
  id: genProfileId(),
  baseUrl: '',
  apiKey: '',
  model: '',
  externalDataEnabled: false,
  externalDataConsentVersion: 1,
})

/** AI 接口配置弹窗：支持多个配置档案，右上分段切换生效档案在关于页完成 */
export function AiConfigDialog({ onClose, onSaved }: ConfigProps) {
  const [state, setState] = useState(() => {
    const loaded = loadAiProfiles()
    if (loaded.profiles.length === 0) {
      const draft = emptyProfile()
      return { profiles: [draft], activeId: draft.id }
    }
    return loaded
  })
  const [editingId, setEditingId] = useState(() => state.activeId || state.profiles[0]?.id || '')
  const editing = state.profiles.find((p) => p.id === editingId) ?? state.profiles[0]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (patchValue: Partial<AiProfile>) =>
    setState((prev) => ({
      ...prev,
      profiles: prev.profiles.map((p) => (p.id === editing.id ? { ...p, ...patchValue } : p)),
    }))

  const addProfile = () => {
    const draft = emptyProfile()
    setState((prev) => ({ ...prev, profiles: [...prev.profiles, draft] }))
    setEditingId(draft.id)
  }

  const removeEditing = () => {
    setState((prev) => {
      const profiles = prev.profiles.filter((p) => p.id !== editing.id)
      const next = profiles.length > 0 ? profiles : [emptyProfile()]
      const activeId = next.some((p) => p.id === prev.activeId) ? prev.activeId : next[0].id
      window.setTimeout(() => setEditingId(next[0].id), 0)
      return { profiles: next, activeId }
    })
  }

  const save = () => {
    const profiles = state.profiles
      .map((p) => ({ ...p, baseUrl: p.baseUrl.trim(), apiKey: p.apiKey.trim(), model: p.model.trim() }))
      .filter((p) => p.baseUrl || p.model || p.apiKey)
    const activeId = profiles.some((p) => p.id === state.activeId)
      ? state.activeId
      : (profiles[0]?.id ?? '')
    saveAiProfiles({ profiles, activeId })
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
          <div className="ai-profile-tabs" role="tablist" aria-label="配置档案">
            {state.profiles.map((p) => (
              <button
                key={p.id}
                role="tab"
                aria-selected={p.id === editing.id}
                className={`ai-profile-tab${p.id === editing.id ? ' active' : ''}`}
                title={p.baseUrl || undefined}
                onClick={() => setEditingId(p.id)}
              >
                {p.model || '未命名'}
                {p.id === state.activeId && <i>生效中</i>}
              </button>
            ))}
            <button className="ai-profile-tab add" onClick={addProfile} title="新增配置">
              ＋ 新增
            </button>
          </div>

          <label className="ai-field">
            <span>API 地址 <small>OpenAI 兼容，如 https://api.example.com/v1</small></span>
            <input
              value={editing.baseUrl}
              onChange={(e) => set({ baseUrl: e.target.value, externalDataEnabled: false })}
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="ai-field">
            <span>API Key <small>仅保存在本浏览器 localStorage，不会上传</small></span>
            <input
              value={editing.apiKey}
              onChange={(e) => set({ apiKey: e.target.value })}
              placeholder="sk-…"
              type="password"
              autoComplete="off"
            />
          </label>
          <label className="ai-field">
            <span>模型名 <small>如 deepseek-chat、qwen-plus、gpt-4o-mini（同时作为档案名）</small></span>
            <input
              value={editing.model}
              onChange={(e) => set({ model: e.target.value })}
              placeholder="model-name"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="ai-external-consent">
            <input
              type="checkbox"
              checked={editing.externalDataEnabled}
              onChange={(event) => set({ externalDataEnabled: event.target.checked })}
            />
            <span>
              <b>允许向此档案配置的外部 AI 接口发送诊断上下文</b>
              <small>
                开启后，提问时可能发送：问题和对话、选中的程序逻辑摘要、当前案例的结构化摘要及来源名称/位置、
                检索到的检修资料片段/引用，以及你明确选择的文本附件截取内容。
              </small>
              <small>
                原始故障文件、完整波形和完整检修资料知识包不会被自动上传。授权仅对当前配置档案生效，可随时关闭。
              </small>
            </span>
          </label>
          <p className="ai-config-note">
            可保存多个接口配置，在关于页"系统配置 → AI 问答接口"中一键切换生效档案。
            请求由浏览器直接发起（本站无后端），接口需允许跨域（CORS）。
          </p>
          <div className="modal-actions">
            <button className="btn text danger" onClick={removeEditing}>删除此配置</button>
            <span className="modal-actions-spacer" />
            <button className="btn text" onClick={onClose}>取消</button>
            <button className="btn filled" onClick={save}>保存全部</button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ============ 对话面板 ============ */

interface PanelProps {
  doc: SymbolsDoc
  chat: AiChat
  onClose: () => void
  onOpenConfig: () => void
}

export function AiChatPanel({ doc, chat, onClose, onOpenConfig }: PanelProps) {
  const running = chat.status === 'running'
  const lastTurn = chat.turns[chat.turns.length - 1]
  const thinking = running && lastTurn?.role === 'assistant' && !lastTurn.content

  return (
    <section className="ai-panel" aria-live="polite">
      <div className="ai-panel-head">
        <span className="ai-panel-title">
          <IconSparkle size={16} />
          AI 问答
          <span className="en">AI Assistant</span>
        </span>
        <span className="ai-panel-actions">
          {running && (
            <button className="btn text" onClick={chat.stop}>
              <IconStop size={13} /> 停止
            </button>
          )}
          {!running && chat.turns.length > 0 && (
            <button className="btn text" onClick={chat.reset}>清空对话</button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="关闭 AI 问答">
            <IconClose size={16} />
          </button>
        </span>
      </div>

      {chat.entityLabels.length > 0 && (
        <div className="ai-entities">
          已注入逻辑：
          {chat.entityLabels.map((label) => (
            <code key={label}>{label}</code>
          ))}
        </div>
      )}

      {chat.status === 'unconfigured' ? (
        <div className="ai-unconfigured">
          <p>尚未配置 AI 接口。填入 API 地址、Key 与模型名后重新发送问题即可。</p>
          <button className="btn filled" onClick={onOpenConfig}>去配置</button>
        </div>
      ) : chat.status === 'external-disabled' ? (
        <div className="ai-unconfigured ai-external-disabled">
          <p>
            当前 AI 接口已配置，但尚未授权发送诊断上下文，本次请求未发送。
            请先查看将发送的数据范围，再为当前配置档案明确开启授权。
          </p>
          <button className="btn filled" onClick={onOpenConfig}>查看并授权</button>
        </div>
      ) : (
        <div className="chat-turns">
          {chat.turns.map((turn, i) =>
            turn.role === 'user' ? (
              <div className="chat-turn user" key={i}>
                <div className="chat-bubble">
                  {turn.content}
                  {turn.attachmentName && <span className="chat-attach">📎 {turn.attachmentName}</span>}
                </div>
              </div>
            ) : (
              <div className="chat-turn assistant" key={i}>
                {turn.content ? <Markdown text={turn.content} doc={doc} /> : null}
              </div>
            ),
          )}
          {thinking && (
            <div className="ai-status">
              <span className="spinner-s" aria-hidden />
              正在组装上下文并等待模型…
            </div>
          )}
          {running && !thinking && (
            <div className="ai-status">
              <span className="spinner-s" aria-hidden />
              生成中…
            </div>
          )}
          {chat.status === 'error' && (
            <div className="ai-error">
              请求失败：{chat.error}
              <span>请检查 API 地址、Key、模型名，以及接口是否允许跨域（CORS）。</span>
              <button className="btn text" onClick={chat.retry}>重试</button>
            </div>
          )}
        </div>
      )}

      {chat.contextText && (
        <details className="ai-context">
          <summary>查看首轮注入的上下文（{chat.contextText.length} 字符）</summary>
          <pre>{chat.contextText}</pre>
        </details>
      )}
    </section>
  )
}
