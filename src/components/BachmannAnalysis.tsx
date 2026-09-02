import { useEffect, useMemo, useState } from 'react'
import type {
  BachmannAlarmFile,
  BachmannNumericFile,
  BachmannNumericLogKind,
  BachmannStateFile,
} from '../diagnostics/bachmann'
import {
  bachmannAlarmHtml,
  bachmannNumericTsv,
  bachmannStateHtml,
} from '../diagnostics/bachmann'
import type { BachmannCaseWarning } from '../diagnostics/bachmannCase'
import type { BachmannWorkerResult } from '../diagnostics/workerProtocol'
import type { DiagnosticProgress } from '../diagnostics/workerClient'
import { IconDownload } from './icons'

interface BachmannAnalysisProps {
  result: BachmannWorkerResult
  warnings: BachmannCaseWarning[]
  parsing: boolean
  progress?: DiagnosticProgress
  progressText: (progress?: DiagnosticProgress) => string
  onCancel: () => void
  cancelled: boolean
  onRetry: () => void
}

const ROLE_LABEL = {
  'first-raised': '本文件首发',
  'coincident-first': '与首条同时',
  subsequent: '后续动作',
  cleared: '清除',
} as const

const KIND_LABEL: Record<BachmannNumericLogKind, string> = {
  pitch: 'Pitch 变桨',
  trip: 'Trip 高速',
  stats: 'Stats 统计',
}

const PAGE_SIZE = 100

function Pager({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages <= 1) return <span className="bachmann-filter-count">共 {total} 条</span>
  return <div className="bachmann-pager">
    <span>共 {total} 条 · 第 {page + 1}/{pages} 页</span>
    <button disabled={page === 0} onClick={() => onChange(page - 1)}>上一页</button>
    <button disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>下一页</button>
  </div>
}

function baseName(path: string): string {
  return path.split(/[\\/]/).at(-1) || path
}

function localTime(value: string): string {
  return value.replace('T', ' ')
}

function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Number.isInteger(value)) return String(value)
  const absolute = Math.abs(value)
  if (absolute >= 1000) return value.toFixed(2)
  if (absolute >= 1) return value.toFixed(5)
  return value.toPrecision(6)
}

function downloadText(contents: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function FileTabs({
  files,
  active,
  onChange,
}: {
  files: Array<{ sourceFile: string; records: unknown[] }>
  active: number
  onChange: (index: number) => void
}) {
  if (files.length < 2) return null
  return <div className="diag-record-tabs bachmann-file-tabs">{files.map((file, index) => (
    <button
      className={active === index ? 'active' : ''}
      key={`${file.sourceFile}-${index}`}
      onClick={() => onChange(index)}
      title={file.sourceFile}
    >
      {baseName(file.sourceFile)} · {file.records.length} 条
    </button>
  ))}</div>
}

function QualityNotes({ file }: { file: { qualities: Array<{ severity: string; message: string }> } }) {
  if (!file.qualities.length) return null
  return <div className="bachmann-quality">{file.qualities.map((quality, index) => (
    <p className={`diag-inline-note ${quality.severity}`} key={`${quality.message}-${index}`}>{quality.message}</p>
  ))}</div>
}

function AlarmTable({ files }: { files: BachmannAlarmFile[] }) {
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const [role, setRole] = useState<'all' | keyof typeof ROLE_LABEL>('all')
  const [page, setPage] = useState(0)
  useEffect(() => setActive(0), [files])
  const file = files[active]
  if (!file) return null
  const normalizedQuery = query.trim().toLowerCase()
  const filtered = file.records.filter((record) => (
    (role === 'all' || record.sequenceRole === role) &&
    (!normalizedQuery || `${record.definition.displayName} ${record.definition.name} ${record.definition.level} ${record.definition.reset}`.toLowerCase().includes(normalizedQuery))
  ))
  const safePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1))
  const visibleRecords = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  const resetView = () => setPage(0)
  return <section className="bachmann-subsection">
    <header>
      <div><b>报警顺序</b><span>首发标签只针对当前文件分段，不跨年份猜测整个案例的绝对首发。</span></div>
      <div className="bachmann-section-actions"><em>{file.records.length} 条 · 通道版本 {file.channelsVersion}</em><button onClick={() => downloadText(bachmannAlarmHtml([file]), `${baseName(file.sourceFile)}.html`, 'text/html;charset=utf-8')}><IconDownload size={14} /> 当前文件 HTML</button></div>
    </header>
    <FileTabs files={files} active={active} onChange={(index) => { setActive(index); setPage(0) }} />
    <QualityNotes file={file} />
    <div className="bachmann-filters">
      <label><span>搜索报警</span><input value={query} placeholder="名称、等级或复位方式" onChange={(event) => { setQuery(event.target.value); resetView() }} /></label>
      <label><span>事件顺序</span><select value={role} onChange={(event) => { setRole(event.target.value as typeof role); resetView() }}><option value="all">全部事件</option>{Object.entries(ROLE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <Pager page={safePage} total={filtered.length} onChange={setPage} />
    </div>
    <div className="bachmann-table-wrap">
      <table className="bachmann-table alarm-table">
        <thead><tr><th>控制器本地时间</th><th>顺序</th><th>状态</th><th>报警</th><th>等级</th><th>复位</th><th>原始证据</th></tr></thead>
        <tbody>{visibleRecords.map((record, index) => <tr className={`role-${record.sequenceRole}`} key={`${record.byteOffset}-${index}`}>
          <td><time>{localTime(record.controllerLocalTimestamp)}</time></td>
          <td><span className={`bachmann-role ${record.sequenceRole}`}>{ROLE_LABEL[record.sequenceRole]}</span></td>
          <td><strong className={record.raised ? 'alarm-on' : 'alarm-off'}>{record.raised ? 'ON' : 'OFF'}</strong></td>
          <td><b>{record.definition.displayName}</b><code>{record.definition.name}</code></td>
          <td><span className="bachmann-code">{record.definition.level || '—'}</span></td>
          <td><span className="bachmann-code">{record.definition.reset || '—'}</span></td>
          <td><span>{baseName(record.sourceFile)}</span><code>字节 {record.byteOffset} · 索引 {record.rawIndex}</code></td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}

function StateTable({ files }: { files: BachmannStateFile[] }) {
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const [machine, setMachine] = useState('all')
  const [page, setPage] = useState(0)
  useEffect(() => setActive(0), [files])
  const file = files[active]
  if (!file) return null
  const normalizedQuery = query.trim().toLowerCase()
  const machines = [...new Set(file.records.map((record) => record.machine.name))]
  const filtered = file.rows.filter((row) => row.records.some((record) =>
    (machine === 'all' || record.machine.name === machine) &&
    (!normalizedQuery || `${record.machine.name} ${record.stateName} ${record.displayStateName}`.toLowerCase().includes(normalizedQuery)),
  ))
  const safePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1))
  const visibleRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  return <section className="bachmann-subsection">
    <header>
      <div><b>状态机序列</b><span>同一控制周期发生的多个状态变化合并显示，但仍保留每条原始记录。</span></div>
      <div className="bachmann-section-actions"><em>{file.records.length} 条原始记录 · {file.rows.length} 个时间点</em><button onClick={() => downloadText(bachmannStateHtml([file]), `${baseName(file.sourceFile)}.html`, 'text/html;charset=utf-8')}><IconDownload size={14} /> 当前文件 HTML</button></div>
    </header>
    <FileTabs files={files} active={active} onChange={(index) => { setActive(index); setPage(0) }} />
    <QualityNotes file={file} />
    <div className="bachmann-filters">
      <label><span>搜索状态</span><input value={query} placeholder="状态机或状态名" onChange={(event) => { setQuery(event.target.value); setPage(0) }} /></label>
      <label><span>状态机</span><select value={machine} onChange={(event) => { setMachine(event.target.value); setPage(0) }}><option value="all">全部状态机</option>{machines.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <Pager page={safePage} total={filtered.length} onChange={setPage} />
    </div>
    <div className="bachmann-table-wrap state-table-wrap">
      <table className="bachmann-table state-table">
        <thead><tr><th>控制器本地时间</th><th>状态变化</th><th>原始证据</th></tr></thead>
        <tbody>{visibleRows.map((row, index) => <tr key={`${row.controllerLocalMilliseconds}-${index}`}>
          <td><time>{localTime(row.controllerLocalTimestamp)}</time></td>
          <td><div className="bachmann-state-changes">{row.records.map((record) => <span key={`${record.byteOffset}-${record.machineIndex}`}><b>{record.machine.name}</b><code>{record.displayStateName}</code></span>)}</div></td>
          <td><span>{baseName(file.sourceFile)}</span><code>{row.records.map((record) => `字节 ${record.byteOffset}`).join('、')}</code></td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}

function NumericPreview({ result }: { result: BachmannWorkerResult }) {
  const sets = useMemo(() => ([
    ['pitch', result.pitch],
    ['trip', result.trip],
    ['stats', result.stats],
  ] as Array<[BachmannNumericLogKind, BachmannNumericFile[]]>).filter((entry) => entry[1].length), [result])
  const [kind, setKind] = useState<BachmannNumericLogKind>('pitch')
  const [active, setActive] = useState(0)
  const selectedSet = sets.find((entry) => entry[0] === kind) || sets[0]
  const selectedKind = selectedSet?.[0]
  const files = selectedSet?.[1] || []
  const file = files[active] || files[0]
  useEffect(() => {
    if (sets.length && !sets.some((entry) => entry[0] === kind)) setKind(sets[0][0])
    setActive(0)
  }, [kind, sets])
  if (!file || !selectedKind) return null
  const previewChannels = file.channels.slice(0, 12)
  const previewRecords = file.records.slice(0, 8)
  return <section className="bachmann-subsection bachmann-numeric">
    <header>
      <div><b>数值日志</b><span>先展示通道与原始行预览；每个二进制文件保持独立，可导出完整 TSV。</span></div>
      <em>{file.records.length} 行 · {file.channels.length} 通道 · 每行 {file.rowBytes} 字节</em>
    </header>
    <div className="bachmann-numeric-kinds">{sets.map(([itemKind, itemFiles]) => <button className={selectedKind === itemKind ? 'active' : ''} key={itemKind} onClick={() => setKind(itemKind)}>{KIND_LABEL[itemKind]} <span>{itemFiles.length}</span></button>)}</div>
    <FileTabs files={files} active={active} onChange={setActive} />
    <QualityNotes file={file} />
    <div className="bachmann-numeric-meta">
      <span><small>源文件</small><b title={file.sourceFile}>{baseName(file.sourceFile)}</b></span>
      <span><small>记录范围</small><b>{file.records[0]?.controllerLocalTimestamp ? `${localTime(file.records[0].controllerLocalTimestamp)} → ${localTime(file.records.at(-1)?.controllerLocalTimestamp || '')}` : file.qualities.some((quality) => quality.code === 'invalid-timestamp') ? '行间时间不可用（文件名仅作线索）' : `相对 ${formatValue(file.records[0]?.relativeTime || 0)} → ${formatValue(file.records.at(-1)?.relativeTime || 0)}`}</b></span>
      <span><small>零填充尾部</small><b>{file.trailingBytes} 字节</b></span>
      <button onClick={() => downloadText(bachmannNumericTsv(file), `${baseName(file.sourceFile)}.txt`, 'text/tab-separated-values;charset=utf-8')}><IconDownload size={15} /> 导出完整 TSV</button>
    </div>
    <div className="bachmann-channel-preview"><b>通道预览</b><div>{file.channels.map((channel) => <span key={`${channel.index}-${channel.name}`}><code>{channel.name}</code><small>{channel.unit ? `内部单位 ${channel.unit}` : channel.displayUnit ? `显示单位 ${channel.displayUnit}（未换算）` : '无单位'}{channel.statistic ? ` · ${channel.statistic}` : ''}</small></span>)}</div></div>
    <div className="bachmann-table-wrap numeric-table-wrap">
      <table className="bachmann-table numeric-table">
        <thead><tr><th>时间</th>{previewChannels.map((channel) => <th key={channel.index} title={channel.name}>{channel.name}</th>)}</tr></thead>
        <tbody>{previewRecords.map((record) => <tr key={record.rowIndex}><td><code>{record.controllerLocalTimestamp ? localTime(record.controllerLocalTimestamp) : formatValue(record.relativeTime)}</code><small>字节 {record.byteOffset}</small></td>{previewChannels.map((channel) => <td key={channel.index}>{formatValue(record.values[channel.index])}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {(file.channels.length > previewChannels.length || file.records.length > previewRecords.length) && <p className="bachmann-preview-note">页面预览前 {previewRecords.length} 行 × {previewChannels.length} 通道；导出文件包含全部 {file.records.length} 行 × {file.channels.length} 通道。</p>}
  </section>
}

export function BachmannAnalysis({
  result,
  warnings,
  parsing,
  progress,
  progressText,
  onCancel,
  cancelled,
  onRetry,
}: BachmannAnalysisProps) {
  const parsedFiles = result.alarms.length + result.states.length + result.pitch.length + result.trip.length + result.stats.length
  return <section className="diag-bachmann">
    <header><div><b>巴赫曼主控故障记录</b><span>BinaryFileConverter 网页端解析 · 原文件边界与证据位置保留</span></div>{parsing
      ? <span className="diag-observer-progress">{progressText(progress)} <button onClick={onCancel}>取消</button></span>
      : cancelled && <span className="diag-observer-progress">解析已取消 <button onClick={onRetry}>重新解析</button></span>}</header>
    {result.errors.map((error, index) => <p className="diag-parse-error" key={`${error.relativePath || 'worker'}-${index}`}>{error.message}</p>)}
    {warnings.length > 0 && <div className="bachmann-warnings" role="alert"><b>时间与文件边界检查</b>{warnings.map((warning, index) => <article className={warning.severity} key={`${warning.code}-${index}`}><strong>{warning.message}</strong><span title={warning.sourceFiles.join('\n')}>涉及 {warning.sourceFiles.length} 个文件 · 点击文件列表可核对原名</span></article>)}</div>}
    {parsedFiles > 0 && <div className="bachmann-summary">
      <span><small>Alarm</small><b>{result.alarms.length} 文件 · {result.alarms.reduce((sum, file) => sum + file.records.length, 0)} 条</b></span>
      <span><small>State</small><b>{result.states.length} 文件 · {result.states.reduce((sum, file) => sum + file.records.length, 0)} 条</b></span>
      <span><small>Pitch</small><b>{result.pitch.length} 文件 · {result.pitch.reduce((sum, file) => sum + file.records.length, 0)} 行</b></span>
      <span><small>Trip</small><b>{result.trip.length} 文件 · {result.trip.reduce((sum, file) => sum + file.records.length, 0)} 行</b></span>
      <span><small>Stats</small><b>{result.stats.length} 文件 · {result.stats.reduce((sum, file) => sum + file.records.length, 0)} 行</b></span>
    </div>}
    <AlarmTable files={result.alarms} />
    <StateTable files={result.states} />
    <NumericPreview result={result} />
  </section>
}
