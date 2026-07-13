import { useEffect, useRef, useState } from 'react'
import { useData } from '../lib/DataContextStore'
import type { ParseFailure } from '../types'
import { IconClose, IconUpload } from './icons'

/** 解析失败提示面板（上传/加载错误共用） */
export function ErrorPanel({ error }: { error: ParseFailure }) {
  return (
    <div className="error-panel" role="alert">
      <h3>无法解析：{error.title}</h3>
      {error.detail && <div className="ep-detail">{error.detail}</div>}
      {error.suggestions.length > 0 && (
        <>
          <div className="ep-hint">建议检查 Suggestions</div>
          <ul>
            {error.suggestions.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

interface Props {
  onClose: () => void
}

/** 数据源切换 / 上传对话框 */
export function SourceDialog({ onClose }: Props) {
  const { sources, activeId, doc, selectSource, uploadFile, uploadError, dismissUploadError } =
    useData()
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragover, setDragover] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    setBusy(true)
    try {
      const ok = await uploadFile(file)
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="modal-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="数据源">
        <div className="modal-head">
          <h2>
            数据源
            <span className="en">Data Source</span>
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconClose />
          </button>
        </div>
        <div className="modal-body">
          {sources.map((s) => (
            <button
              key={s.id}
              className={`source-item ${s.id === activeId ? 'active' : ''}`}
              onClick={() => {
                selectSource(s.id)
                onClose()
              }}
            >
              <span className="si-radio" aria-hidden />
              <span className="si-text">
                <div className="si-label">{s.label}</div>
                <div className="si-file">{s.fileName}</div>
              </span>
              {s.kind === 'upload' && <span className="si-tag">已上传</span>}
            </button>
          ))}

          <button
            className={`upload-zone ${dragover ? 'dragover' : ''}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragover(true)
            }}
            onDragLeave={() => setDragover(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragover(false)
              void handleFiles(e.dataTransfer.files)
            }}
            disabled={busy}
          >
            <IconUpload size={26} />
            <div>
              <strong>{busy ? '解析中…' : '上传 symbols.xml 文件'}</strong>
              <div style={{ fontSize: 11, marginTop: 3 }}>
                点击选择或拖拽到此处
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".xml,text/xml,application/xml"
              hidden
              onChange={(e) => {
                void handleFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </button>

          {uploadError && (
            <div style={{ marginTop: 12 }}>
              <ErrorPanel error={uploadError} />
              <div className="modal-actions" style={{ padding: '8px 0 0' }}>
                <button className="btn text" onClick={dismissUploadError}>
                  知道了
                </button>
              </div>
            </div>
          )}

          {doc && doc.warnings.length > 0 && (
            <div className="warn-list">
              <strong>当前文件解析提示：</strong>
              <ul>
                {doc.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
