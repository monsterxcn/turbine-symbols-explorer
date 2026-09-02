import { useEffect, useMemo, useRef, useState } from 'react'
import {
  scadaColumnStatistics,
  scadaPhaseImbalance,
  type ScadaBeforeFaultFile,
} from '../diagnostics/scada'
import type { DiagnosticProgress } from '../diagnostics/workerClient'
import type { DiagnosticFileIssue } from '../diagnostics/workerProtocol'

const COLORS = ['#0b57d0', '#b3261e', '#188038', '#8a4f00', '#7b1fa2', '#00838f', '#d81b60', '#455a64']
const MAX_SIGNALS = 8

function formatValue(value: number | undefined, digits = 3): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (Number.isInteger(value)) return String(value)
  if (Math.abs(value) >= 1_000) return value.toFixed(1)
  if (Math.abs(value) >= 10) return value.toFixed(2)
  return value.toFixed(digits)
}

function shownTime(value?: { canonical: string; original: string; precisionMs: number }): string {
  if (!value) return '—'
  return value.precisionMs === 60_000 ? `${value.original}（分钟级）` : value.canonical.replace('T', ' ')
}

function initialSignals(file: ScadaBeforeFaultFile): number[] {
  const preferred = ['有功功率', 'l1电流', 'l2电流', 'l3电流', '叶轮转速1', '发电机转速']
  const indices = preferred
    .map((name) => file.trend.columns.findIndex((column) => column.name.toLowerCase() === name.toLowerCase()))
    .filter((index) => index >= 0)
  return indices.length ? indices.slice(0, MAX_SIGNALS) : file.trend.columns.slice(0, 4).map((_, index) => index)
}

function ScadaTrendChart({
  file,
  selected,
}: {
  file: ScadaBeforeFaultFile
  selected: number[]
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [sizeVersion, setSizeVersion] = useState(0)
  const [cursor, setCursor] = useState(() => file.faultMarker?.sampleIndex ?? file.trend.timestamps.length - 1)

  useEffect(() => {
    setCursor(file.faultMarker?.sampleIndex ?? file.trend.timestamps.length - 1)
  }, [file])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setSizeVersion((value) => value + 1))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    context.scale(dpr, dpr)
    context.clearRect(0, 0, width, height)
    const style = getComputedStyle(canvas)
    const foreground = style.getPropertyValue('--md-on-surface-variant').trim() || '#5f6368'
    const grid = style.getPropertyValue('--md-outline-variant').trim() || '#e0e3e7'
    const left = 46
    const right = 18
    const top = 18
    const bottom = 32
    const plotWidth = Math.max(1, width - left - right)
    const plotHeight = Math.max(1, height - top - bottom)
    const last = Math.max(1, file.trend.timestamps.length - 1)
    const x = (sample: number) => left + plotWidth * sample / last

    context.strokeStyle = grid
    context.lineWidth = 1
    for (let line = 0; line <= 4; line += 1) {
      const y = top + plotHeight * line / 4
      context.beginPath()
      context.moveTo(left, y)
      context.lineTo(width - right, y)
      context.stroke()
    }

    selected.forEach((columnIndex, colorIndex) => {
      const column = file.trend.columns[columnIndex]
      if (!column) return
      const minimum = column.minimum
      const maximum = column.maximum
      if (minimum == null || maximum == null) return
      const span = maximum - minimum || 1
      context.strokeStyle = COLORS[colorIndex % COLORS.length]
      context.lineWidth = 1.5
      context.beginPath()
      let drawing = false
      for (let sample = 0; sample < column.values.length; sample += 1) {
        const value = column.values[sample]
        if (!Number.isFinite(value)) {
          drawing = false
          continue
        }
        const sampleX = x(sample)
        const sampleY = top + plotHeight * (1 - (value - minimum) / span)
        if (!drawing) context.moveTo(sampleX, sampleY)
        else context.lineTo(sampleX, sampleY)
        drawing = true
      }
      context.stroke()
    })

    const marker = file.faultMarker
    if (marker?.sampleIndex != null) {
      const markerX = x(marker.sampleIndex)
      context.strokeStyle = '#d93025'
      context.setLineDash(marker.exactSample ? [5, 4] : [2, 4])
      context.beginPath()
      context.moveTo(markerX, top)
      context.lineTo(markerX, top + plotHeight)
      context.stroke()
      context.setLineDash([])
      context.fillStyle = '#d93025'
      context.font = '11px system-ui'
      context.fillText(marker.exactSample ? '故障时刻' : '故障分钟线索', Math.min(markerX + 4, width - 88), top + 12)
    }

    const cursorX = x(cursor)
    context.strokeStyle = foreground
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(cursorX, top)
    context.lineTo(cursorX, top + plotHeight)
    context.stroke()
    context.fillStyle = foreground
    context.font = '10.5px system-ui'
    context.fillText('0', left, height - 10)
    context.textAlign = 'right'
    context.fillText(String(file.trend.timestamps.length - 1), width - right, height - 10)
    context.textAlign = 'center'
    context.fillText('样本序号（按原文件行顺序）', left + plotWidth / 2, height - 10)
    context.textAlign = 'left'
  }, [cursor, file, selected, sizeVersion])

  const moveCursor = (clientX: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rectangle = canvas.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rectangle.left - 46) / Math.max(1, rectangle.width - 64)))
    setCursor(Math.round(ratio * (file.trend.timestamps.length - 1)))
  }
  const timestamp = file.trend.timestamps[cursor]
  const sourceRow = file.trend.sourceRows[cursor]

  return <>
    <canvas
      ref={canvasRef}
      className="diag-scada-canvas"
      tabIndex={0}
      aria-label="SCADA 趋势；移动指针选择样本，左右方向键移动游标"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        moveCursor(event.clientX)
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1 || event.pointerType === 'mouse') moveCursor(event.clientX)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
        event.preventDefault()
        if (event.key === 'Home') setCursor(0)
        else if (event.key === 'End') setCursor(file.trend.timestamps.length - 1)
        else setCursor((current) => Math.max(0, Math.min(
          file.trend.timestamps.length - 1,
          current + (event.key === 'ArrowLeft' ? -1 : 1),
        )))
      }}
    />
    <div className="diag-scada-cursor">
      <div><small>游标</small><b>样本 {cursor} · CSV 第 {sourceRow} 行</b><span>{shownTime(timestamp)}</span></div>
      {selected.map((columnIndex, colorIndex) => {
        const column = file.trend.columns[columnIndex]
        return <div key={columnIndex}>
          <i style={{ background: COLORS[colorIndex % COLORS.length] }} />
          <small>{column.name}</small>
          <b>{formatValue(column.values[cursor])} {column.unit || ''}</b>
        </div>
      })}
    </div>
  </>
}

function SignalPicker({
  file,
  selected,
  setSelected,
}: {
  file: ScadaBeforeFaultFile
  selected: number[]
  setSelected: (indices: number[]) => void
}) {
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLowerCase()
  const shown = file.trend.columns.filter((column) =>
    !normalized || `${column.name} ${column.rawName} ${column.unit || ''}`.toLowerCase().includes(normalized),
  )
  return <div className="diag-scada-signals">
    <header>
      <div><b>趋势信号</b><span>最多同时显示 {MAX_SIGNALS} 个；各信号独立纵轴缩放，不可用曲线高度直接比较不同单位。</span></div>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="筛选 48 个信号" aria-label="筛选 SCADA 信号" />
    </header>
    <div>{shown.map((column) => {
      const selectedIndex = selected.indexOf(column.index - 1)
      const active = selectedIndex >= 0
      return <label className={active ? 'active' : ''} key={column.index}>
        <input
          type="checkbox"
          checked={active}
          disabled={!active && selected.length >= MAX_SIGNALS}
          onChange={() => setSelected(active
            ? selected.filter((index) => index !== column.index - 1)
            : [...selected, column.index - 1])}
        />
        <i style={{ background: active ? COLORS[selectedIndex % COLORS.length] : undefined }} />
        <span><b>{column.name}</b><small>{column.unit || '无单位'} · CSV 第 {column.index + 1} 列</small></span>
      </label>
    })}</div>
  </div>
}

function ScadaFileView({ file }: { file: ScadaBeforeFaultFile }) {
  const [selected, setSelected] = useState(() => initialSignals(file))
  useEffect(() => setSelected(initialSignals(file)), [file])
  const voltageImbalance = useMemo(() => scadaPhaseImbalance(file, 'voltage'), [file])
  const currentImbalance = useMemo(() => scadaPhaseImbalance(file, 'current'), [file])
  const marker = file.faultMarker

  return <div className="diag-scada-file">
    <div className="diag-fault-meta diag-scada-meta">
      <span><small>风机</small><b>{file.turbine || '未确认'}</b></span>
      <span><small>故障时刻</small><b>{shownTime(marker?.time)}</b></span>
      <span><small>趋势范围</small><b>{shownTime(file.trend.startTime)} → {shownTime(file.trend.endTime)}</b></span>
      <span><small>采样证据</small><b>{file.trend.samplePeriodVerified ? `${file.trend.samplePeriodMs! / 1_000} 秒` : '原时间不足以确认'}</b></span>
      <span><small>数据规模</small><b>{file.trend.timestamps.length} 行 · {file.trend.columns.length} 信号</b></span>
      <span><small>编码 / 事件</small><b>{file.encoding} · {file.eventSection?.events.length ?? 0} 条</b></span>
    </div>
    <div className="diag-scada-quality">
      {file.qualities.map((quality, index) => <p className={`diag-inline-note ${quality.severity}`} key={`${quality.code}-${index}`}>
        <b>{quality.severity === 'error' ? '错误' : quality.severity === 'warning' ? '注意' : '记录'}</b>{quality.message}
      </p>)}
    </div>
    <div className="diag-scada-audit">
      {[voltageImbalance, currentImbalance].map((imbalance) => <article key={imbalance.label}>
        <small>{imbalance.label}描述性不平衡</small>
        <b>{imbalance.maximumPercent == null ? '无法计算' : `最大 ${formatValue(imbalance.maximumPercent, 2)}%`}</b>
        <span>{imbalance.sourceRow == null ? '缺少完整三相信号或均值为零' : `CSV 第 ${imbalance.sourceRow} 行；相对三相均值计算，非保护定值`}</span>
      </article>)}
      <article>
        <small>故障标记依据</small>
        <b>{marker?.source === 'metadata' ? '报表内部元数据' : marker ? '仅文件名线索' : '没有可用故障时刻'}</b>
        <span>{marker?.sampleIndex == null ? '未在趋势范围内定位' : marker.exactSample ? `精确对应样本 ${marker.sampleIndex}` : `仅定位到相关分钟的样本 ${marker.sampleIndex}`}</span>
      </article>
    </div>
    <ScadaTrendChart file={file} selected={selected} />
    <div className="diag-scada-stats">
      <div className="head"><b>当前曲线统计</b><span>最小</span><span>最大</span><span>首值 → 末值</span></div>
      {selected.map((columnIndex, colorIndex) => {
        const column = file.trend.columns[columnIndex]
        const statistics = scadaColumnStatistics(column)
        return <div key={columnIndex}>
          <b><i style={{ background: COLORS[colorIndex % COLORS.length] }} />{column.name}<small>{column.unit || '无单位'}</small></b>
          <span>{formatValue(statistics.minimum)}</span>
          <span>{formatValue(statistics.maximum)}</span>
          <span>{formatValue(statistics.first)} → {formatValue(statistics.last)}（Δ {formatValue(statistics.change)}）</span>
        </div>
      })}
    </div>
    <SignalPicker file={file} selected={selected} setSelected={setSelected} />
    <section className="diag-scada-events">
      <header><div><b>SCADA 报警事件</b><span>只表示本文件记录到的事件；第一行不自动等同于主控首发报警或故障根因。</span></div></header>
      {file.eventSection ? <div className="diag-table-scroll"><table>
        <thead><tr><th>报警时间</th><th>名称</th><th>刹车等级</th><th>item 名称</th><th>来源</th></tr></thead>
        <tbody>{file.eventSection.events.map((event, index) => <tr key={`${event.sourceRow}-${index}`}>
          <td>{event.time.original}</td><td>{event.name || '—'}</td><td>{event.brakeLevel || '—'}</td><td><code>{event.itemName || '—'}</code></td><td>CSV 第 {event.sourceRow} 行</td>
        </tr>)}</tbody>
      </table></div> : <p className="diag-scada-no-events">此文件没有可识别的报警事件区，只能分析趋势。</p>}
    </section>
  </div>
}

export function ScadaAnalysis({
  files,
  errors,
  parsing,
  progress,
  progressText,
  onCancel,
  cancelled,
  onRetry,
}: {
  files: ScadaBeforeFaultFile[]
  errors: DiagnosticFileIssue[]
  parsing: boolean
  progress?: DiagnosticProgress
  progressText: (progress?: DiagnosticProgress) => string
  onCancel: () => void
  cancelled: boolean
  onRetry: () => void
}) {
  const [active, setActive] = useState(0)
  useEffect(() => {
    if (active >= files.length) setActive(0)
  }, [active, files.length])
  return <section className="diag-scada">
    <header><div><b>SCADA 故障数据分析</b><span>趋势粗筛、故障标记与 SCADA 事件证据</span></div>{parsing
      ? <span className="diag-observer-progress">{progressText(progress)} <button onClick={onCancel}>取消</button></span>
      : cancelled && <span className="diag-observer-progress">解析已取消 <button onClick={onRetry}>重新解析</button></span>}</header>
    {errors.map((error, index) => <p className="diag-parse-error" key={`${error.relativePath || 'worker'}-${index}`}>{error.message}</p>)}
    {files.length > 1 && <div className="diag-record-tabs">{files.map((file, index) => <button className={active === index ? 'active' : ''} key={`${file.relativePath}-${index}`} onClick={() => setActive(index)}>{file.turbine || `文件 ${index + 1}`} · {file.metadata.faultTime?.original || file.fileName}</button>)}</div>}
    {files[active] && <ScadaFileView file={files[active]} />}
  </section>
}
