import { useEffect, useRef, useState, type DragEvent } from 'react'
import { replaceRoute } from '../../../lib/router'
import { loadFaultCodeBook } from '../../../lib/converter/data'
import type { FaultCodeBook } from '../../../lib/converter/faultCodes'
import { IconUpload } from '../../../components/icons'
import {
  filesFromDataTransfer,
  fromFileList,
  intakeFiles,
  recordingSession,
  sortRecordings,
  type PickedFile,
  type RecordingFile,
} from './recordingSession'
import { RecordList } from './RecordList'
import { RecordView } from './RecordView'
import { ManualBrowser } from './ManualBrowser'

const TOOL = 'fault-recording'

/** 检修工具 · 变频器故障录波：录波查看（本机解析）与故障排查手册查询两个分区 */
export function FaultRecordingTool({ params }: { params: string[] }) {
  const tab = params[0] === 'codes' ? 'codes' : 'records'
  const [book, setBook] = useState<FaultCodeBook | null>(null)
  const [bookError, setBookError] = useState('')

  useEffect(() => {
    loadFaultCodeBook().then(setBook, (error) => setBookError(error instanceof Error ? error.message : String(error)))
  }, [])

  return (
    <div className="tool tool-flt">
      <div className="tool-tabs" role="tablist" aria-label="故障录波工具">
        <button type="button" role="tab" aria-selected={tab === 'records'} onClick={() => replaceRoute('tools', TOOL)}>
          录波查看 <span className="en">Recordings</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'codes'} onClick={() => replaceRoute('tools', TOOL, 'codes')}>
          故障代码手册 <span className="en">Code Manual</span>
        </button>
      </div>
      {bookError && <p className="flt-error">故障排查手册加载失败：{bookError}</p>}
      {tab === 'records' ? <RecordingsPanel book={book} /> : <ManualBrowser book={book} />}
    </div>
  )
}

function RecordingsPanel({ book }: { book: FaultCodeBook | null }) {
  const [files, setFiles] = useState<RecordingFile[]>(recordingSession.files)
  const [selectedId, setSelectedId] = useState<string | null>(recordingSession.selectedId)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [dragging, setDragging] = useState(false)
  const [modelVersion, setModelVersion] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    recordingSession.files = files
    recordingSession.selectedId = selectedId
  }, [files, selectedId])

  // React 不认识 webkitdirectory 属性，挂载后直接设置
  useEffect(() => {
    if (folderRef.current) folderRef.current.webkitdirectory = true
  }, [])

  const addPicked = async (picked: PickedFile[]) => {
    if (picked.length === 0) return
    setBusy(true)
    const { added, skipped } = await intakeFiles(picked, files)
    const next = sortRecordings([...files, ...added])
    setFiles(next)
    setBusy(false)
    const bad = added.filter((item) => item.error).length
    setNote(
      [
        `新增 ${added.length} 个录波`,
        bad ? `${bad} 个无法读取` : '',
        skipped ? `跳过 ${skipped} 个非 .flt 或重复文件` : '',
      ].filter(Boolean).join('，'),
    )
    // 只加入一个可读录波时直接打开
    const readable = added.filter((item) => item.header)
    if (readable.length === 1) setSelectedId(readable[0].id)
  }

  const onDrop = async (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    await addPicked(await filesFromDataTransfer(event.dataTransfer))
  }

  const selected = files.find((item) => item.id === selectedId && item.header) ?? null

  return (
    <div
      className={`flt-panel ${selected ? 'has-selection' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".flt"
        multiple
        hidden
        onChange={(event) => {
          void addPicked(fromFileList(event.target.files))
          event.target.value = ''
        }}
      />
      <input
        ref={folderRef}
        type="file"
        hidden
        onChange={(event) => {
          void addPicked(fromFileList(event.target.files))
          event.target.value = ''
        }}
      />

      {files.length === 0 ? (
        <div className="flt-drop">
          <IconUpload size={30} />
          <p className="fd-title">拖入 .flt 故障录波文件，或整个 fault 文件夹</p>
          <p className="fd-sub">
            支持龙源变频器 Observer 网关 SD 卡中的录波（afe/fault、inu/fault）。文件只在本机浏览器中解析，不会上传。
          </p>
          <div className="fd-actions">
            <button type="button" className="primary" onClick={() => fileRef.current?.click()} disabled={busy}>选择文件</button>
            <button type="button" onClick={() => folderRef.current?.click()} disabled={busy}>选择文件夹</button>
          </div>
          {busy && <p className="fd-sub">正在读取…</p>}
          {note && <p className="fd-sub">{note}</p>}
        </div>
      ) : (
        <>
          <aside className="flt-side">
            <RecordList
              files={files}
              selectedId={selected?.id ?? null}
              book={book}
              modelVersion={modelVersion}
              onSelect={setSelectedId}
              onAddFiles={() => fileRef.current?.click()}
              onAddFolder={() => folderRef.current?.click()}
              onClear={() => {
                setFiles([])
                setSelectedId(null)
                setNote('')
              }}
            />
            {(busy || note) && <p className="flt-list-note">{busy ? '正在读取…' : note}</p>}
          </aside>
          <section className="flt-main">
            {selected ? (
              <RecordView
                key={selected.id}
                item={selected}
                book={book}
                onBack={() => setSelectedId(null)}
                onProfileChange={() => setModelVersion((value) => value + 1)}
              />
            ) : (
              <div className="flt-placeholder">从左侧选择一条录波查看波形与故障说明</div>
            )}
          </section>
        </>
      )}
      {dragging && <div className="flt-drop-overlay">松开以加入录波</div>}
    </div>
  )
}
