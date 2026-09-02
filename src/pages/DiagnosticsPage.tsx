import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  applyCaseIntegrityWarnings,
  assessCaseReadiness,
  diagnosticKindNeedsParsing,
  resolveDiagnosticAnalysisStatus,
} from '../diagnostics/completeness'
import { markExactDuplicates, uniqueDiagnosticRelativePaths } from '../diagnostics/fileRecognition'
import { auditBachmannCase, bachmannLogNameTimestamp } from '../diagnostics/bachmannCase'
import type { BachmannWorkerResult, DiagnosticFileIssue, HistoryWorkerResult } from '../diagnostics/workerProtocol'
import {
  observerChannelStatistics,
  observerDefinitionAppliedToRecord,
  observerFaultCsv,
  observerFaultJson,
  observerTimeMs,
  type ObserverFaultRecord,
} from '../diagnostics/observer'
import type { DiagnosticSource } from '../diagnostics/types'
import {
  inspectDiagnosticFiles,
  parseBachmannInWorker,
  parseHistoryInWorker,
  parseObserverInWorker,
  parseScadaInWorker,
  type DiagnosticProgress,
} from '../diagnostics/workerClient'
import { BachmannAnalysis } from '../components/BachmannAnalysis'
import { ScadaAnalysis } from '../components/ScadaAnalysis'
import { EvidenceTimeline } from '../components/EvidenceTimeline'
import { QliCachePanel } from '../components/FastFoolsCache'
import { DiagnosticReportView } from '../components/DiagnosticReportView'
import { ObserverComparison } from '../components/ObserverComparison'
import { DiagnosticCasePicker } from '../components/DiagnosticCasePicker'
import { IconDownload, IconUpload, IconWaveform } from '../components/icons'
import type { ScadaWorkerResult } from '../diagnostics/workerProtocol'
import { buildUnifiedTimeline, type ClockOffsets } from '../diagnostics/timeline'
import { buildDiagnosticReport, openPrintableReport, reportToJson, reportToMarkdown } from '../diagnostics/report'
import { snapshotFromDiagnosticData, useDiagnosticCase } from '../diagnostics/caseContext'
import { groupDiagnosticSources, pathBelongsToCase, sourceIdsToClearCase, type DiagnosticCaseGroup } from '../diagnostics/caseGrouping'
import { wallClockMilliseconds } from '../diagnostics/timeline'
import { useKnowledge } from '../lib/KnowledgeContextStore'
import { completeDiagnosticTask, invalidateDiagnosticTask, isCurrentDiagnosticTask } from '../diagnostics/taskGuard'
import { lookupObserverFaultCodeForProfile } from '../diagnostics/faultCodeCatalog'
import { OBSERVER_PROFILE_CATALOG, type ObserverProfileId } from '../diagnostics/observerProfileCatalog'

const MAX_TIMELINE_EXPANDED_MEASUREMENTS = 20_000
const MAX_TIMELINE_EXPANDED_MEASUREMENTS_TOTAL = 20_000
const MAX_IMPORTED_FILE_CARDS = 200

interface ImportedFile {
  file: File
  source: DiagnosticSource
}

const KIND_LABEL: Record<DiagnosticSource['kind'], string> = {
  'observer-fault': 'Observer 录波',
  'observer-device-definition': '设备定义',
  'bachmann-symbols': 'symbols 程序表',
  'bachmann-alarm': '主控报警',
  'bachmann-state': '主控状态',
  'bachmann-pitch': '变桨记录',
  'bachmann-trip': '停机记录',
  'bachmann-stats': '统计记录',
  'bachmann-converted-log': '已转换日志',
  'scada-before-fault': 'SCADA 五分钟',
  'history-export': '历史趋势',
  'history-cache': 'FastFools 缓存',
  unknown: '未识别',
}

const CONFIDENCE_LABEL = {
  'very-low': '很低', low: '较低', medium: '中等', high: '较高',
} as const

const COLORS = ['#0b57d0', '#b3261e', '#188038', '#8a4f00', '#7b1fa2', '#00838f', '#d81b60', '#455a64']

function downloadText(contents: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function workerFiles(imported: ImportedFile[]) {
  return imported
    .filter((item) => !item.source.qualities.some((quality) => quality.code === 'duplicate'))
    .map((item) => ({
      file: item.file,
      relativePath: item.source.relativePath,
      kind: item.source.kind,
    }))
}

function useObserverImport(imported: ImportedFile[], profileId?: ObserverProfileId) {
  const [records, setRecords] = useState<ObserverFaultRecord[]>([])
  const [parsedPaths, setParsedPaths] = useState<string[]>([])
  const [errors, setErrors] = useState<DiagnosticFileIssue[]>([])
  const [parsing, setParsing] = useState(false)
  const [progress, setProgress] = useState<DiagnosticProgress>()
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const [cancelled, setCancelled] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const observerFiles = imported.filter((item) =>
      (item.source.kind === 'observer-fault' || item.source.kind === 'observer-device-definition') && item.file.size > 0,
    )
    if (!observerFiles.length) {
      setRecords([])
      setParsedPaths([])
      setErrors([])
      setParsing(false)
      setProgress(undefined)
      setCancelled(false)
      return
    }
    const controller = new AbortController()
    controllerRef.current = controller
    const isCurrent = () => isCurrentDiagnosticTask(controller, controllerRef.current)
    setCancelled(false)
    setParsing(true)
    setProgress({ stage: 'definition', completed: 0, total: imported.length, fileName: '' })
    void parseObserverInWorker(workerFiles(imported), profileId, setProgress, controller.signal).then((result) => {
      if (!completeDiagnosticTask(controllerRef, controller)) return
      setRecords(result.records)
      setParsedPaths(result.parsedPaths)
      setErrors(result.errors)
      setParsing(false)
      setProgress(undefined)
    }).catch((reason) => {
      if (!isCurrent() || (reason instanceof DOMException && reason.name === 'AbortError')) return
      if (!completeDiagnosticTask(controllerRef, controller)) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setErrors(observerFiles.map((item) => ({ relativePath: item.source.relativePath, message })))
      setParsing(false)
      setProgress(undefined)
    })
    return () => {
      invalidateDiagnosticTask(controllerRef, controller)
    }
  }, [attempt, imported, profileId])
  const cancel = () => {
    const controller = controllerRef.current
    if (!controller) return
    invalidateDiagnosticTask(controllerRef, controller)
    setRecords([])
    setParsedPaths([])
    setErrors([])
    setParsing(false)
    setProgress(undefined)
    setCancelled(true)
  }
  const retry = () => {
    if (controllerRef.current) return
    setCancelled(false)
    setAttempt((value) => value + 1)
  }
  return { records, parsedPaths, errors, parsing, progress, cancelled, cancel, retry }
}

const EMPTY_BACHMANN_RESULT: BachmannWorkerResult = {
  alarms: [], states: [], pitch: [], trip: [], stats: [], parsedPaths: [], symbolsPathByLogPath: {}, errors: [],
}

function useBachmannImport(imported: ImportedFile[]) {
  const [result, setResult] = useState<BachmannWorkerResult>(EMPTY_BACHMANN_RESULT)
  const [parsing, setParsing] = useState(false)
  const [progress, setProgress] = useState<DiagnosticProgress>()
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const [cancelled, setCancelled] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const bachmannFiles = imported.filter((item) =>
      item.file.size > 0 && /^bachmann-(symbols|alarm|state|pitch|trip|stats)$/.test(item.source.kind),
    )
    if (!bachmannFiles.length) {
      setResult(EMPTY_BACHMANN_RESULT)
      setParsing(false)
      setProgress(undefined)
      setCancelled(false)
      return
    }
    const controller = new AbortController()
    controllerRef.current = controller
    const isCurrent = () => isCurrentDiagnosticTask(controller, controllerRef.current)
    setCancelled(false)
    setResult(EMPTY_BACHMANN_RESULT)
    setParsing(true)
    setProgress({ stage: 'definition', completed: 0, total: bachmannFiles.length, fileName: '' })
    void parseBachmannInWorker(workerFiles(imported), setProgress, controller.signal).then((next) => {
      if (!completeDiagnosticTask(controllerRef, controller)) return
      setResult(next)
      setParsing(false)
      setProgress(undefined)
    }).catch((reason) => {
      if (!isCurrent() || (reason instanceof DOMException && reason.name === 'AbortError')) return
      if (!completeDiagnosticTask(controllerRef, controller)) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setResult({
        ...EMPTY_BACHMANN_RESULT,
        errors: bachmannFiles.map((item) => ({ relativePath: item.source.relativePath, message })),
      })
      setParsing(false)
      setProgress(undefined)
    })
    return () => {
      invalidateDiagnosticTask(controllerRef, controller)
    }
  }, [attempt, imported])
  const cancel = () => {
    const controller = controllerRef.current
    if (!controller) return
    invalidateDiagnosticTask(controllerRef, controller)
    setResult(EMPTY_BACHMANN_RESULT)
    setParsing(false)
    setProgress(undefined)
    setCancelled(true)
  }
  const retry = () => {
    if (controllerRef.current) return
    setCancelled(false)
    setAttempt((value) => value + 1)
  }
  return { result, parsing, progress, cancelled, cancel, retry }
}

const EMPTY_SCADA_RESULT: ScadaWorkerResult = { files: [], errors: [] }

function useScadaImport(imported: ImportedFile[]) {
  const [result, setResult] = useState<ScadaWorkerResult>(EMPTY_SCADA_RESULT)
  const [parsing, setParsing] = useState(false)
  const [progress, setProgress] = useState<DiagnosticProgress>()
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const [cancelled, setCancelled] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const csvFiles = imported.filter((item) =>
      item.file.size > 0 && item.source.kind === 'scada-before-fault',
    )
    if (!csvFiles.length) {
      setResult(EMPTY_SCADA_RESULT)
      setParsing(false)
      setProgress(undefined)
      setCancelled(false)
      return
    }
    const controller = new AbortController()
    controllerRef.current = controller
    const isCurrent = () => isCurrentDiagnosticTask(controller, controllerRef.current)
    setCancelled(false)
    setResult(EMPTY_SCADA_RESULT)
    setParsing(true)
    setProgress({ stage: 'scada-csv', completed: 0, total: csvFiles.length, fileName: '' })
    void parseScadaInWorker(workerFiles(imported), setProgress, controller.signal).then((next) => {
      if (!completeDiagnosticTask(controllerRef, controller)) return
      setResult(next)
      setParsing(false)
      setProgress(undefined)
    }).catch((reason) => {
      if (!isCurrent() || (reason instanceof DOMException && reason.name === 'AbortError')) return
      if (!completeDiagnosticTask(controllerRef, controller)) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setResult({ files: [], errors: csvFiles.map((item) => ({ relativePath: item.source.relativePath, message })) })
      setParsing(false)
      setProgress(undefined)
    })
    return () => {
      invalidateDiagnosticTask(controllerRef, controller)
    }
  }, [attempt, imported])
  const cancel = () => {
    const controller = controllerRef.current
    if (!controller) return
    invalidateDiagnosticTask(controllerRef, controller)
    setResult(EMPTY_SCADA_RESULT)
    setParsing(false)
    setProgress(undefined)
    setCancelled(true)
  }
  const retry = () => {
    if (controllerRef.current) return
    setCancelled(false)
    setAttempt((value) => value + 1)
  }
  return { result, parsing, progress, cancelled, cancel, retry }
}

const EMPTY_HISTORY_RESULT: HistoryWorkerResult = { files: [], errors: [], qliFiles: [], qliErrors: [] }

function useHistoryImport(imported: ImportedFile[]) {
  const [result, setResult] = useState<HistoryWorkerResult>(EMPTY_HISTORY_RESULT)
  const [parsing, setParsing] = useState(false)
  const [progress, setProgress] = useState<DiagnosticProgress>()
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const [cancelled, setCancelled] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const historyFiles = imported.filter((item) => item.file.size > 0 && (
      item.source.kind === 'history-export' || item.source.kind === 'history-cache'
    ))
    if (!historyFiles.length) {
      setResult(EMPTY_HISTORY_RESULT)
      setParsing(false)
      setProgress(undefined)
      setCancelled(false)
      return
    }
    const controller = new AbortController()
    controllerRef.current = controller
    const isCurrent = () => isCurrentDiagnosticTask(controller, controllerRef.current)
    setCancelled(false)
    setResult(EMPTY_HISTORY_RESULT)
    setParsing(true)
    setProgress({ stage: 'history-csv', completed: 0, total: historyFiles.length, fileName: '' })
    void parseHistoryInWorker(workerFiles(imported), setProgress, controller.signal).then((next) => {
      if (!completeDiagnosticTask(controllerRef, controller)) return
      setResult(next)
      setParsing(false)
      setProgress(undefined)
    }).catch((reason) => {
      if (!isCurrent() || (reason instanceof DOMException && reason.name === 'AbortError')) return
      if (!completeDiagnosticTask(controllerRef, controller)) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setResult({
        files: [],
        errors: historyFiles.filter((item) => item.source.kind === 'history-export').map((item) => ({ relativePath: item.source.relativePath, message })),
        qliFiles: [],
        qliErrors: historyFiles.filter((item) => item.source.kind === 'history-cache').map((item) => ({ relativePath: item.source.relativePath, message })),
      })
      setParsing(false)
      setProgress(undefined)
    })
    return () => {
      invalidateDiagnosticTask(controllerRef, controller)
    }
  }, [attempt, imported])
  const cancel = () => {
    const controller = controllerRef.current
    if (!controller) return
    invalidateDiagnosticTask(controllerRef, controller)
    setResult(EMPTY_HISTORY_RESULT)
    setParsing(false)
    setProgress(undefined)
    setCancelled(true)
  }
  const retry = () => {
    if (controllerRef.current) return
    setCancelled(false)
    setAttempt((value) => value + 1)
  }
  return { result, parsing, progress, cancelled, cancel, retry }
}

function Waveform({ record }: { record: ObserverFaultRecord }) {
  const hasDefinitions = record.channels.some((channel) => channel.definition)
  const faultCode = lookupObserverFaultCodeForProfile(record.header.faultCode, record.header.side, record.observerProfileId)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<{ x: number; start: number; end: number } | null>(null)
  const [visible, setVisible] = useState(() => new Set(record.channels.slice(0, 4).map((channel) => channel.index)))
  const [cursorA, setCursorA] = useState(() => Math.round((record.header.sampleLength - 1) * 0.35))
  const [cursorB, setCursorB] = useState(() => Math.round((record.header.sampleLength - 1) * 0.65))
  const [view, setView] = useState(() => ({ start: 0, end: record.header.sampleLength - 1 }))
  const [canvasSizeVersion, setCanvasSizeVersion] = useState(0)
  const [raw, setRaw] = useState(!hasDefinitions)
  const lastSample = record.header.sampleLength - 1
  const minimumSpan = Math.min(10, lastSample)

  const clampedWindow = (start: number, span: number) => {
    const safeSpan = Math.max(minimumSpan, Math.min(lastSample, Math.round(span)))
    const safeStart = Math.max(0, Math.min(lastSample - safeSpan, Math.round(start)))
    return { start: safeStart, end: safeStart + safeSpan }
  }

  const zoomAt = (factor: number, anchor = (view.start + view.end) / 2) => {
    setView((current) => {
      const span = current.end - current.start
      const nextSpan = Math.max(minimumSpan, Math.min(lastSample, Math.round(span * factor)))
      const ratio = span === 0 ? 0.5 : (anchor - current.start) / span
      return clampedWindow(anchor - nextSpan * ratio, nextSpan)
    })
  }

  const panBy = (samples: number) => {
    setView((current) => clampedWindow(current.start + samples, current.end - current.start))
  }

  const resetView = () => setView({ start: 0, end: lastSample })

  useEffect(() => {
    setVisible(new Set(record.channels.slice(0, 4).map((channel) => channel.index)))
    setCursorA(Math.round((record.header.sampleLength - 1) * 0.35))
    setCursorB(Math.round((record.header.sampleLength - 1) * 0.65))
    setView({ start: 0, end: record.header.sampleLength - 1 })
    setRaw(!record.channels.some((channel) => channel.definition))
  }, [record])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setCanvasSizeVersion((version) => version + 1))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, height)
    const style = getComputedStyle(canvas)
    const foreground = style.getPropertyValue('--md-on-surface-variant').trim() || '#5f6368'
    const grid = style.getPropertyValue('--md-outline-variant').trim() || '#e0e3e7'
    const left = 54
    const right = 16
    const top = 18
    const bottom = 32
    const plotW = width - left - right
    const plotH = height - top - bottom
    const viewSpan = Math.max(1, view.end - view.start)
    const sampleX = (sample: number) => left + plotW * (sample - view.start) / viewSpan
    ctx.strokeStyle = grid
    ctx.lineWidth = 1
    for (let line = 0; line <= 4; line += 1) {
      const y = top + plotH * line / 4
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke()
    }
    const selected = record.channels.filter((channel) => visible.has(channel.index))
    selected.forEach((channel) => {
      const values = raw ? channel.raw : channel.engineering
      let min = Number.POSITIVE_INFINITY
      let max = Number.NEGATIVE_INFINITY
      const first = Math.max(0, Math.floor(view.start))
      const last = Math.min(values.length - 1, Math.ceil(view.end))
      for (let sample = first; sample <= last; sample += 1) {
        min = Math.min(min, values[sample]); max = Math.max(max, values[sample])
      }
      const span = max - min || 1
      ctx.strokeStyle = COLORS[channel.index % COLORS.length]
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (let sample = first; sample <= last; sample += 1) {
        const x = sampleX(sample)
        const y = top + plotH * (1 - (values[sample] - min) / span)
        if (sample === first) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke()
    })
    const triggerX = sampleX(record.header.triggerSampleIndex)
    if (record.header.triggerSampleIndex >= view.start && record.header.triggerSampleIndex <= view.end) {
      ctx.strokeStyle = '#d93025'; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(triggerX, top); ctx.lineTo(triggerX, top + plotH); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = foreground; ctx.font = '11px system-ui'; ctx.fillText('触发', triggerX + 4, height - 10)
    }
    for (const [sample, color, label] of [[cursorA, '#7b1fa2', 'A'], [cursorB, '#00838f', 'B']] as const) {
      if (sample < view.start || sample > view.end) continue
      const x = sampleX(sample)
      ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke()
      ctx.fillStyle = color; ctx.font = '11px system-ui'; ctx.fillText(label, x + 4, top + 12)
    }
    ctx.fillStyle = foreground; ctx.font = '11px system-ui'
    ctx.fillText(`${observerTimeMs(record, view.start)} ms`, left, height - 10)
    ctx.textAlign = 'right'; ctx.fillText(`${observerTimeMs(record, view.end)} ms`, width - right, height - 10); ctx.textAlign = 'left'
  }, [canvasSizeVersion, cursorA, cursorB, raw, record, view, visible])

  const deltaMs = Math.abs(observerTimeMs(record, cursorB) - observerTimeMs(record, cursorA))
  const selectedChannels = record.channels.filter((channel) => visible.has(channel.index))
  const displayedValue = (channel: ObserverFaultRecord['channels'][number], sample: number) =>
    (raw ? channel.raw : channel.engineering)[sample]
  const formatValue = (value: number) => {
    if (!Number.isFinite(value)) return '—'
    if (Number.isInteger(value)) return String(value)
    if (Math.abs(value) >= 1000) return value.toFixed(1)
    if (Math.abs(value) >= 10) return value.toFixed(2)
    return value.toFixed(4)
  }
  return (
    <section className="diag-wave-card">
      <div className="diag-wave-head">
        <div><b>故障录波</b><span>{record.fileName}</span></div>
        <div className="diag-wave-actions">
          <button className={raw ? '' : 'active'} disabled={!hasDefinitions} title={hasDefinitions ? '' : '没有可用通道定义，不能显示工程值'} onClick={() => setRaw(false)}>工程值</button>
          <button className={raw ? 'active' : ''} onClick={() => setRaw(true)}>原始值</button>
          <button onClick={() => downloadText(observerFaultCsv(record, !raw), `${record.header.timestamp.replaceAll(':', '-')}.csv`, 'text/csv;charset=utf-8')}><IconDownload size={15} /> CSV</button>
          <button onClick={() => downloadText(observerFaultJson(record), `${record.header.timestamp.replaceAll(':', '-')}.json`, 'application/json;charset=utf-8')}><IconDownload size={15} /> JSON</button>
        </div>
      </div>
      <div className="diag-fault-meta">
        <span><small>当前档案</small><b>{record.observerProfileName || '未选择'}</b></span>
        <span><small>Observer</small><b>{record.observerVersion || '版本未确认'}</b></span>
        <span><small>设备</small><b>{record.header.deviceId} · {record.header.side === 'grid' ? '网侧' : '机侧'}</b></span>
        <span><small>故障码</small><b>{record.header.faultCodeHex}</b></span>
        <span><small>时间</small><b>{record.header.timestamp.replace('T', ' ')}</b></span>
        <span><small>采样</small><b>{record.header.sampleLength} 点 · {record.header.samplePeriodMs} ms</b></span>
        <span><small>触发点</small><b>{record.header.triggerSampleIndex}</b></span>
        <span><small>游标 Δt</small><b>{deltaMs.toFixed(3)} ms</b></span>
      </div>
      <div className={`diag-fault-code-reference ${faultCode ? 'covered' : 'uncovered'}`}>
        <div className="diag-fault-code-title">
          <b>{record.header.faultCodeHex} · 十进制 {record.header.faultCode}</b>
          <span>{faultCode ? faultCode.name : record.observerProfileId ? '当前档案手册未覆盖' : '尚未选择对应故障手册'}</span>
        </div>
        {faultCode ? <>
          <p><strong>手册排查入口：</strong>{faultCode.troubleshooting}</p>
          <small>出处：{faultCode.source}，{faultCode.locator}。仅手册释义，非当前根因结论；请核对设备型号、软件版本和现场配置。</small>
        </> : <p>{record.observerProfileId
          ? '当前档案对应手册未覆盖该代码，未生成替代建议。'
          : '尚未选择与现场设备匹配的 Observer/变频器档案，因此不会套用任何版本的故障手册。'}</p>}
      </div>
      {record.qualities.map((quality) => <p className={`diag-inline-note ${quality.severity}`} key={quality.message}>{quality.message}</p>)}
      <div className="diag-wave-tools" aria-label="波形视图控制">
        <button onClick={() => zoomAt(0.5)} aria-label="放大波形">＋ 放大</button>
        <button onClick={() => zoomAt(2)} aria-label="缩小波形">－ 缩小</button>
        <button onClick={() => panBy(-(view.end - view.start) * 0.25)} aria-label="向前平移波形">← 前移</button>
        <button onClick={() => panBy((view.end - view.start) * 0.25)} aria-label="向后平移波形">后移 →</button>
        <button onClick={resetView} disabled={view.start === 0 && view.end === lastSample}>复位</button>
        <span>显示 {view.start}–{view.end} 点 · {observerTimeMs(record, view.start).toFixed(3)}–{observerTimeMs(record, view.end).toFixed(3)} ms</span>
      </div>
      <canvas
        ref={canvasRef}
        className="diag-wave-canvas"
        aria-label="Observer 故障录波波形；滚轮缩放，拖动平移，方向键平移，加减键缩放"
        tabIndex={0}
        onWheel={(event) => {
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          const plotLeft = 54
          const plotWidth = Math.max(1, rect.width - plotLeft - 16)
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left - plotLeft) / plotWidth))
          const anchor = view.start + ratio * (view.end - view.start)
          if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
            panBy((event.deltaX || event.deltaY) / plotWidth * (view.end - view.start))
          } else {
            zoomAt(event.deltaY > 0 ? 1.25 : 0.8, anchor)
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragRef.current = { x: event.clientX, start: view.start, end: view.end }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag) return
          const width = Math.max(1, event.currentTarget.clientWidth - 70)
          const span = drag.end - drag.start
          setView(clampedWindow(drag.start - (event.clientX - drag.x) / width * span, span))
        }}
        onPointerUp={(event) => {
          dragRef.current = null
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => { dragRef.current = null }}
        onDoubleClick={resetView}
        onKeyDown={(event) => {
          const span = view.end - view.start
          if (event.key === 'ArrowLeft') panBy(-Math.max(1, span * 0.1))
          else if (event.key === 'ArrowRight') panBy(Math.max(1, span * 0.1))
          else if (event.key === '+' || event.key === '=') zoomAt(0.5)
          else if (event.key === '-') zoomAt(2)
          else if (event.key === 'Home') resetView()
          else return
          event.preventDefault()
        }}
      />
      <div className="diag-cursors">
        <label><b>A</b><span>{cursorA} 点 · {observerTimeMs(record, cursorA).toFixed(3)} ms</span><input aria-label="游标 A" type="range" min="0" max={lastSample} step="1" value={cursorA} onChange={(event) => setCursorA(Number(event.target.value))} /></label>
        <label><b>B</b><span>{cursorB} 点 · {observerTimeMs(record, cursorB).toFixed(3)} ms</span><input aria-label="游标 B" type="range" min="0" max={lastSample} step="1" value={cursorB} onChange={(event) => setCursorB(Number(event.target.value))} /></label>
      </div>
      {selectedChannels.length > 0 && <div className="diag-cursor-values">
        <div className="head"><b>游标通道值</b><span>A</span><span>B</span><span>Δy (B−A)</span></div>
        {selectedChannels.map((channel) => {
          const valueA = displayedValue(channel, cursorA)
          const valueB = displayedValue(channel, cursorB)
          const unit = raw ? '' : channel.definition?.unit || ''
          return <div key={channel.index}>
            <b><i style={{ background: COLORS[channel.index % COLORS.length] }} />{channel.definition?.name || channel.addressHex}</b>
            <span>{formatValue(valueA)} {unit}</span><span>{formatValue(valueB)} {unit}</span><span>{formatValue(valueB - valueA)} {unit}</span>
          </div>
        })}
      </div>}
      <div className="diag-channel-grid">
        {record.channels.map((channel) => {
          const stats = observerChannelStatistics(record, channel)
          const selected = visible.has(channel.index)
          const definition = channel.definition
          const conversion = definition
            ? definition.type === 'float'
              ? '原始 IEEE 754 浮点值'
              : definition.type === 'bit'
                ? `第 ${definition.qbit} 位： (raw >>> ${definition.qbit}) & 1`
                : definition.qbit === 0
                  ? '原始有符号/无符号整数值（Q 位 0）'
                  : `raw / 2^${definition.qbit}`
            : ''
          return (
            <label className={selected ? 'selected' : ''} key={`${channel.index}-${channel.addressHex}`}>
              <input type="checkbox" checked={selected} onChange={() => setVisible((current) => {
                const next = new Set(current); if (next.has(channel.index)) next.delete(channel.index); else next.add(channel.index); return next
              })} />
              <i style={{ background: selected ? COLORS[channel.index % COLORS.length] : undefined }} />
              <span>
                <b>{definition?.hint || definition?.name || channel.addressHex}</b>
                <code>{definition?.name || '未匹配 .dev 定义'} · 地址 {channel.addressHex}</code>
                {definition ? <small>{definition.type} · Q{definition.qbit} · {definition.unit || '无单位'} · {conversion}</small> : <small className="unmapped">只能显示原始值，缺少可靠通道定义</small>}
              </span>
              <small>{stats.minimum.toFixed(2)} ~ {stats.maximum.toFixed(2)} {definition?.unit || ''}</small>
            </label>
          )
        })}
      </div>
    </section>
  )
}

export function DiagnosticsPage() {
  const [imported, setImported] = useState<ImportedFile[]>([])
  const [observerProfileId, setObserverProfileId] = useState<ObserverProfileId | ''>('')
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importProgress, setImportProgress] = useState<DiagnosticProgress>()
  const [importError, setImportError] = useState('')
  const [importNotice, setImportNotice] = useState('')
  const importControllerRef = useRef<AbortController | undefined>(undefined)
  const fileRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const {
    records,
    parsedPaths: observerParsedPaths,
    errors,
    parsing,
    progress: observerProgress,
    cancelled: observerCancelled,
    cancel: cancelObserver,
    retry: retryObserver,
  } = useObserverImport(imported, observerProfileId || undefined)
  const {
    result: bachmannResult,
    parsing: bachmannParsing,
    progress: bachmannProgress,
    cancelled: bachmannCancelled,
    cancel: cancelBachmann,
    retry: retryBachmann,
  } = useBachmannImport(imported)
  const {
    result: scadaResult,
    parsing: scadaParsing,
    progress: scadaProgress,
    cancelled: scadaCancelled,
    cancel: cancelScada,
    retry: retryScada,
  } = useScadaImport(imported)
  const {
    result: historyResult,
    parsing: historyParsing,
    progress: historyProgress,
    cancelled: historyCancelled,
    cancel: cancelHistory,
    retry: retryHistory,
  } = useHistoryImport(imported)
  const [activeRecord, setActiveRecord] = useState(0)
  const [fileFilter, setFileFilter] = useState('')
  const [clockOffsets, setClockOffsets] = useState<ClockOffsets>({})
  const [reportPrintError, setReportPrintError] = useState('')
  const [activeCaseId, setActiveCaseId] = useState('')
  const { setSnapshot } = useDiagnosticCase()
  const { index: knowledgeIndex } = useKnowledge()
  const selectedObserverProfile = OBSERVER_PROFILE_CATALOG.find((profile) => profile.id === observerProfileId)
  const resolvedObserverProfile = selectedObserverProfile ?? OBSERVER_PROFILE_CATALOG.find((profile) =>
    records.some((record) => record.observerProfileId === profile.id),
  )
  const needsV2Profile = !observerProfileId && records.some((record) =>
    /^(afe|inu)_v2\.0$/i.test(record.header.deviceId) && !record.observerProfileId,
  )
  const parsedPaths = useMemo(() => new Set([
    ...observerParsedPaths,
    ...bachmannResult.parsedPaths,
    ...bachmannResult.alarms.map((file) => file.sourceFile),
    ...bachmannResult.states.map((file) => file.sourceFile),
    ...bachmannResult.pitch.map((file) => file.sourceFile),
    ...bachmannResult.trip.map((file) => file.sourceFile),
    ...bachmannResult.stats.map((file) => file.sourceFile),
    ...scadaResult.files.map((file) => file.relativePath),
    ...historyResult.files.map((file) => file.relativePath),
    ...historyResult.qliFiles.map((file) => file.relativePath),
  ]), [bachmannResult, historyResult.files, historyResult.qliFiles, observerParsedPaths, scadaResult.files])
  const parseIssues = useMemo(() => [
    ...errors,
    ...bachmannResult.errors,
    ...scadaResult.errors,
    ...historyResult.errors,
    ...historyResult.qliErrors,
  ], [bachmannResult.errors, errors, historyResult.errors, historyResult.qliErrors, scadaResult.errors])
  const issuesByPath = useMemo(() => {
    const grouped = new Map<string, string[]>()
    for (const issue of parseIssues) {
      if (!issue.relativePath) continue
      grouped.set(issue.relativePath, [...(grouped.get(issue.relativePath) ?? []), issue.message])
    }
    return grouped
  }, [parseIssues])
  const failedPaths = useMemo(() => new Set(issuesByPath.keys()), [issuesByPath])
  const groupingHints = useMemo(() => {
    const turbines: Record<string, string | undefined> = {}
    const anchorTimesMs: Record<string, number | undefined> = {}
    const add = (path: string, turbine?: string, time?: number) => {
      if (turbine) turbines[path] = turbine
      if (time != null && Number.isFinite(time)) anchorTimesMs[path] = time
    }
    for (const file of scadaResult.files) add(file.relativePath, file.turbine, file.faultMarker?.time.localTimeMs)
    for (const file of historyResult.files) add(file.relativePath, file.turbine)
    for (const file of historyResult.qliFiles) {
      const series = file.historySeries.find((item) => item.turbine)
      add(file.relativePath, series?.turbine, series?.startTime.localTimeMs)
    }
    for (const record of records) add(record.fileName, record.turbine, wallClockMilliseconds(record.header.timestamp))
    for (const file of [...bachmannResult.alarms, ...bachmannResult.states]) {
      const first = file.records[0]
      add(file.sourceFile, undefined, first?.controllerLocalMilliseconds ?? bachmannLogNameTimestamp(file.sourceFile)?.milliseconds)
    }
    for (const file of [...bachmannResult.trip, ...bachmannResult.stats]) {
      const first = file.records.find((record) => record.controllerLocalTimestamp)
      add(file.sourceFile, undefined, first?.originalTime ?? bachmannLogNameTimestamp(file.sourceFile)?.milliseconds)
    }
    for (const file of bachmannResult.pitch) {
      // Pitch 的 originalTime 是文件内相对时间；文件名时间只作案例归属锚点，
      // 不会写回逐行记录或统一时间线。
      add(file.sourceFile, undefined, bachmannLogNameTimestamp(file.sourceFile)?.milliseconds)
    }
    return { turbines, anchorTimesMs }
  }, [bachmannResult.alarms, bachmannResult.pitch, bachmannResult.states, bachmannResult.stats, bachmannResult.trip, historyResult.files, historyResult.qliFiles, records, scadaResult.files])
  const caseGroups = useMemo(() => {
    const supportingSourceIdsBySourceId: Record<string, string[] | undefined> = {}
    for (const fault of imported.filter((item) => item.source.kind === 'observer-fault')) {
      const record = records.find((candidate) =>
        candidate.fileName === fault.source.relativePath || candidate.fileName === fault.file.name,
      )
      if (!record) continue
      const definitions = imported
        .filter((item) => item.source.kind === 'observer-device-definition')
        .filter((item) => observerDefinitionAppliedToRecord(record, item.source.relativePath))
        .map((item) => item.source.id)
      if (definitions.length) supportingSourceIdsBySourceId[fault.source.id] = definitions
    }
    const sourceByPath = new Map(imported.map((item) => [item.source.relativePath, item.source]))
    for (const [logPath, symbolsPath] of Object.entries(bachmannResult.symbolsPathByLogPath)) {
      const log = sourceByPath.get(logPath)
      const symbols = sourceByPath.get(symbolsPath)
      if (!log || symbols?.kind !== 'bachmann-symbols') continue
      supportingSourceIdsBySourceId[log.id] = [
        ...new Set([...(supportingSourceIdsBySourceId[log.id] ?? []), symbols.id]),
      ]
    }
    return groupDiagnosticSources(imported.map((item) => item.source), {
      ...groupingHints,
      supportingSourceIdsBySourceId,
    })
  }, [bachmannResult.symbolsPathByLogPath, groupingHints, imported, records])
  useEffect(() => {
    if (caseGroups.length <= 1) {
      if (activeCaseId) setActiveCaseId('')
      return
    }
    if (!caseGroups.some((group) => group.id === activeCaseId)) setActiveCaseId(caseGroups[0].id)
  }, [activeCaseId, caseGroups])
  const activeCase: DiagnosticCaseGroup | undefined = caseGroups.length > 1
    ? caseGroups.find((group) => group.id === activeCaseId) ?? caseGroups[0]
    : undefined
  const belongsToActiveCase = useCallback((path: string, sourceId?: string) => !activeCase ||
    (sourceId ? activeCase.sourceIds.includes(sourceId) || activeCase.supportingSourceIds.includes(sourceId) : false) ||
    pathBelongsToCase(path, activeCase), [activeCase])
  const scopedImported = useMemo(() => imported.filter((item) => belongsToActiveCase(item.source.relativePath, item.source.id)), [belongsToActiveCase, imported])
  const scopedRecords = useMemo(() => records.filter((record) => belongsToActiveCase(record.fileName)), [belongsToActiveCase, records])
  const filteredImported = useMemo(() => {
    const query = fileFilter.trim().toLocaleLowerCase('zh-CN')
    return query
      ? imported.filter((item) => `${item.source.name}\n${item.source.relativePath}\n${KIND_LABEL[item.source.kind]}`.toLocaleLowerCase('zh-CN').includes(query))
      : imported
  }, [fileFilter, imported])
  const scopedObserverErrors = useMemo(() => errors.filter((error) => !error.relativePath || belongsToActiveCase(error.relativePath)), [belongsToActiveCase, errors])
  const scopedBachmannResult = useMemo(() => ({
    ...bachmannResult,
    alarms: bachmannResult.alarms.filter((file) => belongsToActiveCase(file.sourceFile)),
    states: bachmannResult.states.filter((file) => belongsToActiveCase(file.sourceFile)),
    pitch: bachmannResult.pitch.filter((file) => belongsToActiveCase(file.sourceFile)),
    trip: bachmannResult.trip.filter((file) => belongsToActiveCase(file.sourceFile)),
    stats: bachmannResult.stats.filter((file) => belongsToActiveCase(file.sourceFile)),
    parsedPaths: bachmannResult.parsedPaths.filter((path) => belongsToActiveCase(path)),
    errors: bachmannResult.errors.filter((error) => !error.relativePath || belongsToActiveCase(error.relativePath)),
  }), [belongsToActiveCase, bachmannResult])
  const scopedScadaResult = useMemo(() => ({
    ...scadaResult,
    files: scadaResult.files.filter((file) => belongsToActiveCase(file.relativePath)),
    errors: scadaResult.errors.filter((error) => !error.relativePath || belongsToActiveCase(error.relativePath)),
  }), [belongsToActiveCase, scadaResult])
  const scopedHistoryResult = useMemo(() => ({
    ...historyResult,
    files: historyResult.files.filter((file) => belongsToActiveCase(file.relativePath)),
    qliFiles: historyResult.qliFiles.filter((file) => belongsToActiveCase(file.relativePath)),
    errors: historyResult.errors.filter((error) => !error.relativePath || belongsToActiveCase(error.relativePath)),
    qliErrors: historyResult.qliErrors.filter((error) => !error.relativePath || belongsToActiveCase(error.relativePath)),
  }), [belongsToActiveCase, historyResult])
  const readinessSources = useMemo(() => scopedImported.map((item) => {
    const source = diagnosticKindNeedsParsing(item.source.kind) ? {
      ...item.source,
      analysisStatus: resolveDiagnosticAnalysisStatus(item.source, parsedPaths, failedPaths),
    } : item.source
    if (source.kind !== 'observer-fault') return source
    const record = scopedRecords.find((candidate) => candidate.fileName === item.source.relativePath || candidate.fileName === item.file.name)
    if (!record) return { ...source, observerDefinitionMatched: false }
    const definitionProblem = record.qualities.some((quality) =>
      quality.code === 'definition-missing' || quality.code === 'definition-mismatch' ||
      quality.code === 'unknown-device',
    )
    return {
      ...source,
      observerDeviceId: record.header.deviceId,
      observerProfileId: record.observerProfileId,
      observerDefinitionMatched: !definitionProblem,
      observerUnmappedChannelCount: record.channels.filter((channel) => !channel.definition).length,
    }
  }), [failedPaths, parsedPaths, scopedImported, scopedRecords])
  const baseReadiness = useMemo(() => assessCaseReadiness(readinessSources), [readinessSources])
  const bachmannWarnings = useMemo(() => auditBachmannCase(
    scopedImported.filter((item) => item.source.kind.startsWith('bachmann-')).map((item) => item.source.relativePath),
    scopedBachmannResult,
  ), [scopedBachmannResult, scopedImported])
  const timeline = useMemo(() => {
    const base = buildUnifiedTimeline({
      sources: scopedImported.map((item) => item.source),
      scada: scopedScadaResult.files,
      history: scopedHistoryResult.files,
      qli: scopedHistoryResult.qliFiles,
      bachmann: scopedBachmannResult,
      observer: scopedRecords,
      offsets: clockOffsets,
      maxExpandedMeasurementsPerSource: MAX_TIMELINE_EXPANDED_MEASUREMENTS,
      maxExpandedMeasurementsTotal: MAX_TIMELINE_EXPANDED_MEASUREMENTS_TOTAL,
    })
    const boundaries = bachmannWarnings.filter((warning) =>
      warning.code === 'mixed-years' || warning.code === 'multiple-case-directories',
    ).map((warning) => ({
      code: 'case-boundary-conflict' as const,
      severity: 'error' as const,
      sourceIds: base.sources.filter((source) => warning.sourceFiles.includes(source.relativePath)).map((source) => source.id),
      message: warning.message,
    }))
    return boundaries.length ? { ...base, warnings: [...base.warnings, ...boundaries] } : base
  }, [bachmannWarnings, clockOffsets, scopedBachmannResult, scopedHistoryResult.files, scopedHistoryResult.qliFiles, scopedImported, scopedRecords, scopedScadaResult.files])
  const readiness = useMemo(
    () => applyCaseIntegrityWarnings(baseReadiness, timeline.warnings),
    [baseReadiness, timeline.warnings],
  )
  const report = useMemo(() => buildDiagnosticReport(
    readiness,
    timeline,
    scopedImported.map((item) => item.source),
    {
      observer: scopedRecords,
      pitch: scopedBachmannResult.pitch,
      history: scopedHistoryResult.files,
      qli: scopedHistoryResult.qliFiles,
      knowledge: knowledgeIndex,
    },
  ), [knowledgeIndex, readiness, scopedBachmannResult.pitch, scopedHistoryResult.files, scopedHistoryResult.qliFiles, scopedImported, scopedRecords, timeline])
  const caseSnapshot = useMemo(() => scopedImported.length
    ? snapshotFromDiagnosticData(readiness, report, readinessSources, timeline)
    : null, [readiness, readinessSources, report, scopedImported.length, timeline])

  useEffect(() => {
    setSnapshot(caseSnapshot)
  }, [caseSnapshot, setSnapshot])

  const addFiles = async (files: File[]) => {
    if (!files.length || importing) return
    const controller = new AbortController()
    importControllerRef.current = controller
    setImporting(true)
    setImportError('')
    setImportNotice('')
    setImportProgress({ stage: 'recognize', completed: 0, total: files.length, fileName: '' })
    try {
      const relativePaths = uniqueDiagnosticRelativePaths(
        files.map((file) => ({
          name: file.name,
          relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined,
        })),
        imported.map((item) => item.source.relativePath),
      )
      const sources = await inspectDiagnosticFiles(
        files.map((file, index) => ({ file, relativePath: relativePaths[index]! })),
        setImportProgress,
        controller.signal,
      )
      // A worker result may arrive at the same time as a user cancellation. Never
      // commit that stale batch after the user has chosen to abandon it.
      if (controller.signal.aborted || importControllerRef.current !== controller) return
      const next = files.map((file, index): ImportedFile => ({ file, source: sources[index] }))
      setImported((current) => {
        const combined = [...current, ...next]
        const marked = markExactDuplicates(combined.map((item) => item.source))
        return combined.map((item, index) => ({ ...item, source: marked[index] }))
      })
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        setImportError(reason instanceof Error ? reason.message : String(reason))
      }
    } finally {
      if (importControllerRef.current === controller) {
        importControllerRef.current = undefined
        setImporting(false)
        setImportProgress(undefined)
      }
    }
  }

  const cancelCurrentImport = () => {
    const controller = importControllerRef.current
    if (!controller) return
    // Clear the current reference before aborting so a late worker result cannot
    // be committed by the awaiting import task.
    importControllerRef.current = undefined
    controller.abort()
    setImporting(false)
    setImportProgress(undefined)
    setImportNotice('已取消本次导入，本批文件未加入当前案例；可立即重新选择文件。')
  }

  useEffect(() => {
    if (activeRecord >= scopedRecords.length) setActiveRecord(0)
  }, [activeRecord, scopedRecords.length])

  const clearCurrentCase = () => {
    // Clear the shared AI case first so no navigation can observe stale evidence.
    cancelCurrentImport()
    cancelObserver()
    cancelBachmann()
    cancelScada()
    cancelHistory()
    setSnapshot(null)
    const sourceIdsToRemove = activeCase ? sourceIdsToClearCase(activeCase, caseGroups) : undefined
    setImported((current) => sourceIdsToRemove
      ? current.filter((item) => !sourceIdsToRemove.has(item.source.id))
      : [])
    setClockOffsets({})
    setActiveRecord(0)
    setImporting(false)
    setImportProgress(undefined)
    setImportError('')
    setImportNotice('')
    setReportPrintError('')
  }

  const progressText = (progress: DiagnosticProgress | undefined) => {
    if (!progress) return ''
    const stage = progress.stage === 'hash' ? '计算内容指纹'
        : progress.stage === 'recognize' ? '识别文件'
        : progress.stage === 'definition' ? '解析定义'
        : progress.stage === 'bachmann-log' ? '解析主控日志'
        : progress.stage === 'scada-csv' ? '解析 SCADA 数据'
          : progress.stage === 'history-csv' ? '解析历史趋势'
            : progress.stage === 'history-qli' ? '解析 FastFools 缓存' : '解析录波'
    return `${stage} ${progress.completed}/${progress.total}${progress.fileName ? ` · ${progress.fileName}` : ''}`
  }

  return (
    <div className="page page-diagnostics">
      <div className="page-head"><IconWaveform size={21} /><h1 className="ph-zh">故障诊断</h1><span className="ph-en">Evidence Diagnostics</span></div>
      <div className="diag-layout">
        <section
          className={`diag-drop ${dragging ? 'dragging' : ''}`}
          onDragEnter={(event) => { event.preventDefault(); setDragging(true) }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); if (!importing) void addFiles([...event.dataTransfer.files]) }}
        >
          <IconUpload size={30} />
          <div><b>拖入故障文件或完整记录文件夹</b><span>所有解析均在当前浏览器本地完成，不会自动上传原始数据。</span></div>
          <div><button className="btn filled" disabled={importing} onClick={() => fileRef.current?.click()}>选择文件</button><button className="btn text" disabled={importing} onClick={() => folderRef.current?.click()}>选择文件夹</button></div>
          <input ref={fileRef} hidden type="file" multiple onChange={(event) => { void addFiles([...(event.target.files || [])]); event.target.value = '' }} />
          <input ref={folderRef} hidden type="file" multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(event) => { void addFiles([...(event.target.files || [])]); event.target.value = '' }} />
        </section>
        <section className={`diag-observer-profile ${needsV2Profile ? 'needs-selection' : ''}`}>
          <div>
            <b>Observer / 变频器档案</b>
            <span>通道定义与故障手册同步切换</span>
          </div>
          <label>
            <span>现场设备</span>
            <select
              aria-label="选择 Observer 和变频器档案"
              value={observerProfileId}
              onChange={(event) => setObserverProfileId(event.target.value as ObserverProfileId | '')}
            >
              <option value="">自动识别（V2.0 需要人工选择）</option>
              {OBSERVER_PROFILE_CATALOG.map((profile) => <option value={profile.id} key={profile.id}>
                {profile.label} · {profile.observerVersion}
              </option>)}
            </select>
          </label>
          <div className="diag-observer-profile-detail">
            {resolvedObserverProfile ? <>
              <b>{resolvedObserverProfile.label}</b>
              <span>{resolvedObserverProfile.observerVersion}</span>
              <small>{resolvedObserverProfile.manual}</small>
            </> : <>
              <b>{needsV2Profile ? '请确认 V2.0 现场设备代次' : '等待 Observer 录波'}</b>
              <span>{needsV2Profile ? 'V2.3.1b 与 V2.4.1 文件头相同，不能自动判断。' : 'V3.20 录波会自动采用新变频器档案。'}</span>
              <small>用户无需再单独上传 .dev；额外 .dev 只用于一致性校验。</small>
            </>}
          </div>
        </section>
        {(importing || importError || importNotice) && <section className={`diag-worker-status ${importError ? 'error' : ''}`} aria-live="polite">
          <div><b>{importError ? '导入未完成' : importNotice ? '导入已取消' : '正在本地整理案例'}</b><span>{importError || importNotice || progressText(importProgress)}</span></div>
          {importing && <><progress max={Math.max(1, importProgress?.total || 1)} value={importProgress?.completed || 0} /><button onClick={cancelCurrentImport}>取消</button></>}
        </section>}

        {imported.length > 0 && caseGroups.length > 1 && activeCase && <DiagnosticCasePicker
          groups={caseGroups}
          activeCase={activeCase}
          onChange={setActiveCaseId}
        />}

        {imported.length === 0 ? (
          <div className="diag-empty"><IconWaveform size={38} /><b>先建立一个故障案例</b><span>可同时放入 SCADA CSV、巴赫曼日志、symbols、Observer .flt 和历史趋势文件。Observer 设备定义已内置，系统会先检查资料完整性，再开始诊断。</span></div>
        ) : (
          <>
            <section className="diag-readiness">
              <header><div><b>资料完整性</b><span>Evidence readiness</span></div><em className={`confidence ${readiness.confidence}`}>置信基础：{CONFIDENCE_LABEL[readiness.confidence]}</em></header>
              <p>{readiness.confidenceReason}</p>
              <div className="diag-received">{readiness.received.map((item) => <span key={item.kind}>{item.summary}</span>)}</div>
              {readiness.capabilities.length > 0 && <div className="diag-can"><b>当前能做什么</b><ul>{readiness.capabilities.map((item) => <li key={item}>{item}</li>)}</ul></div>}
              {readiness.requests.length > 0 && <div className="diag-requests"><b>建议补取的数据</b>{readiness.requests.slice(0, 5).map((item) => <article key={item.id}><header><strong>{item.title}</strong><em className={item.impact}>影响 {item.impact === 'high' ? '高' : item.impact === 'medium' ? '中' : '低'}</em></header><dl><div><dt>已有资料</dt><dd>{item.available}</dd></div><div><dt>能判断</dt><dd>{item.canDetermine}</dd></div><div><dt>当前缺口</dt><dd>{item.gap}</dd></div><div><dt>获取方法</dt><dd>{item.method}</dd></div><div><dt>点位 / 范围</dt><dd>{item.recommendedSignals.join('、')}；{item.timeRange}</dd></div><div><dt>诊断帮助</dt><dd>{item.benefit}</dd></div></dl></article>)}</div>}
            </section>

            <DiagnosticReportView
              report={report}
              onDownloadMarkdown={() => downloadText(reportToMarkdown(report), 'wind-turbine-diagnostic-report.md', 'text/markdown;charset=utf-8')}
              onDownloadJson={() => downloadText(reportToJson(report), 'wind-turbine-diagnostic-report.json', 'application/json;charset=utf-8')}
              onPrintPdf={() => {
                const result = openPrintableReport(report)
                setReportPrintError(result === 'opened' ? ''
                  : result === 'blocked' ? '浏览器阻止了打印窗口。请允许此页面打开新窗口后重试，或下载 Markdown/JSON 归档。'
                    : '无法写入打印文档。请关闭已打开的空白打印窗口后重试，或下载 Markdown/JSON 归档。')
              }}
              printError={reportPrintError}
            />

            <section className="diag-files">
              <header><div><b>已导入文件</b><span>显示 {Math.min(filteredImported.length, MAX_IMPORTED_FILE_CARDS)} / {filteredImported.length} · 总计 {imported.length}</span></div><button onClick={clearCurrentCase}>{activeCase ? '清空当前案例' : '清空全部资料'}</button></header>
              {imported.length > 30 && <div className="diag-file-filter"><input value={fileFilter} onChange={(event) => setFileFilter(event.target.value)} placeholder="筛选文件名、路径或类型" aria-label="筛选已导入文件" />{filteredImported.length > MAX_IMPORTED_FILE_CARDS && <span>为保持页面流畅，仅渲染前 {MAX_IMPORTED_FILE_CARDS} 项；继续输入可定位其余来源。</span>}</div>}
              <div>{filteredImported.slice(0, MAX_IMPORTED_FILE_CARDS).map((item) => {
                const source = readinessSources.find((candidate) => candidate.id === item.source.id && candidate.relativePath === item.source.relativePath) ?? item.source
                const fileIssues = issuesByPath.get(item.source.relativePath) ?? []
                // Definitions stay outside the evidence timeline, but the file list
                // must reveal when a selected recording was decoded with one.
                const usedByActiveObserver = item.source.kind === 'observer-device-definition' &&
                  scopedRecords.some((record) => observerDefinitionAppliedToRecord(record, item.source.relativePath))
                const status = source.analysisStatus ?? resolveDiagnosticAnalysisStatus(item.source, parsedPaths, failedPaths)
                const current = belongsToActiveCase(item.source.relativePath, item.source.id) || usedByActiveObserver
                const statusLabel = item.source.qualities.some((quality) => quality.code === 'duplicate')
                  ? '内容重复'
                  : usedByActiveObserver
                    ? '已用于录波解码'
                    : status === 'parsed'
                      ? '已解析'
                      : status === 'failed'
                        ? '解析失败'
                        : '待解析'
                return <article className={current ? 'current-case-source' : 'other-case-source'} key={item.source.id + item.source.relativePath}>
                  <span className={`kind kind-${item.source.kind}`}>{KIND_LABEL[item.source.kind]}</span>
                  <div><b>{item.source.name}</b><small>{item.source.relativePath !== item.source.name ? item.source.relativePath : ''}</small></div>
                  <em>{humanSize(item.source.size)}</em>
                  {caseGroups.length > 1 && <span className="diag-source-case">{usedByActiveObserver ? '当前案例定义' : current ? '当前案例' : '其他案例'}</span>}
                  {diagnosticKindNeedsParsing(item.source.kind) && <span className={`diag-file-status ${usedByActiveObserver ? 'parsed' : status || 'pending'}`}>{statusLabel}</span>}
                  {item.source.qualities.filter((quality) => quality.code !== 'valid').map((quality) => <p key={quality.code}>{quality.message}</p>)}
                  {fileIssues.map((issue, index) => <p key={`${issue}-${index}`}>{issue}</p>)}
                </article>
              })}</div>
            </section>

            {timeline.sources.length > 0 && <EvidenceTimeline
              timeline={timeline}
              offsets={clockOffsets}
              onOffsetsChange={setClockOffsets}
            />}

            {(historyParsing || historyCancelled || scopedHistoryResult.errors.length > 0 || scopedHistoryResult.qliErrors.length > 0 || scopedHistoryResult.files.length > 0 || scopedHistoryResult.qliFiles.length > 0) && <section className="diag-history">
              <header><div><b>FastFools 历史趋势</b><span>History export · 已接入统一时间线</span></div>{historyParsing
                ? <span className="diag-observer-progress">{progressText(historyProgress)} <button onClick={cancelHistory}>取消</button></span>
                : historyCancelled && <span className="diag-observer-progress">解析已取消 <button onClick={retryHistory}>重新解析</button></span>}</header>
              {scopedHistoryResult.errors.map((error, index) => <p className="diag-parse-error" key={`${error.relativePath || 'worker'}-${index}`}>{error.message}</p>)}
              {scopedHistoryResult.qliErrors.map((error, index) => <p className="diag-parse-error" key={`${error.relativePath || 'worker'}-${index}`}>{error.message}</p>)}
              <div className="history-file-cards">{scopedHistoryResult.files.map((file) => <article key={file.relativePath}>
                <div><b>{file.fileName}</b><small>{file.turbine || '风机号未从文件名/点名确认'} · {file.encoding} · {file.headerStyle === 'fastfools-two-row' ? 'FastFools 两行表头' : '单点表头'}</small></div>
                <dl><div><dt>时间范围</dt><dd>{file.startTime.original} → {file.endTime.original}</dd></div><div><dt>数据规模</dt><dd>{file.timestamps.length.toLocaleString()} 点 · {file.signals.length} 信号</dd></div><div><dt>采样间隔</dt><dd>{file.samplePeriodMs == null ? '未验证' : `${file.samplePeriodMs / 1_000} 秒`}</dd></div></dl>
                <div className="history-signal-list">{file.signals.slice(0, 12).map((signal) => <span key={signal.pointName}><b>{signal.description || signal.pointName}</b><code>{signal.pointName}</code><small>{signal.minimum ?? '—'} ~ {signal.maximum ?? '—'}</small></span>)}{file.signals.length > 12 && <em>另有 {file.signals.length - 12} 个信号，可在统一时间线启用“测量样本”后筛选。</em>}</div>
                {file.qualities.filter((quality) => quality.code !== 'valid').map((quality, index) => <p className={`diag-inline-note ${quality.severity}`} key={`${quality.code}-${index}`}>{quality.message}</p>)}
              </article>)}</div>
              <p className="history-boundary">点位数值按导出原值显示。CSV 不含可靠单位时不会根据名称猜单位；如需确认单位，应结合对应 symbols.xml 或有出处的点表。</p>
              {scopedHistoryResult.qliFiles.length > 0 && <QliCachePanel files={scopedHistoryResult.qliFiles} historyFiles={scopedHistoryResult.files} />}
            </section>}

            {(scadaParsing || scadaCancelled || scopedScadaResult.errors.length > 0 || scopedScadaResult.files.length > 0) && <ScadaAnalysis
              files={scopedScadaResult.files}
              errors={scopedScadaResult.errors}
              parsing={scadaParsing}
              progress={scadaProgress}
              progressText={progressText}
              onCancel={cancelScada}
              cancelled={scadaCancelled}
              onRetry={retryScada}
            />}

            {(bachmannParsing || bachmannCancelled || scopedBachmannResult.errors.length > 0 || scopedBachmannResult.alarms.length > 0 ||
              scopedBachmannResult.states.length > 0 || scopedBachmannResult.pitch.length > 0 ||
              scopedBachmannResult.trip.length > 0 || scopedBachmannResult.stats.length > 0) && <BachmannAnalysis
              result={scopedBachmannResult}
              warnings={bachmannWarnings}
              parsing={bachmannParsing}
              progress={bachmannProgress}
              progressText={progressText}
              onCancel={cancelBachmann}
              cancelled={bachmannCancelled}
              onRetry={retryBachmann}
            />}

            {(parsing || observerCancelled || scopedObserverErrors.length > 0 || scopedRecords.length > 0) && <section className="diag-observer">
              <header><b>Observer 录波分析</b>{parsing
                ? <span className="diag-observer-progress">{progressText(observerProgress)} <button onClick={cancelObserver}>取消</button></span>
                : observerCancelled && <span className="diag-observer-progress">解析已取消 <button onClick={retryObserver}>重新解析</button></span>}</header>
              {scopedObserverErrors.map((error, index) => <p className="diag-parse-error" key={`${error.relativePath || 'worker'}-${index}`}>{error.message}</p>)}
              {scopedRecords.length > 1 && (scopedRecords.length <= 30
                ? <div className="diag-record-tabs">{scopedRecords.map((record, index) => <button className={index === activeRecord ? 'active' : ''} key={record.fileName} onClick={() => setActiveRecord(index)}>{record.turbine || `录波 ${index + 1}`} · {record.header.side === 'grid' ? '网侧' : '机侧'} · {record.header.faultCodeHex}</button>)}</div>
                : <label className="diag-record-select">
                    <span>查看单份录波 <small>{activeRecord + 1} / {scopedRecords.length}</small></span>
                    <select value={activeRecord} onChange={(event) => setActiveRecord(Number(event.target.value))}>
                      {scopedRecords.map((record, index) => <option value={index} key={record.fileName}>
                        {index + 1}. {record.turbine || '风机号未确认'} · {record.header.side === 'grid' ? '网侧' : '机侧'} · {record.header.faultCodeHex} · {record.fileName.split(/[\\/]/).at(-1)}
                      </option>)}
                    </select>
                  </label>)}
              <ObserverComparison records={scopedRecords} />
              {scopedRecords[activeRecord] && <Waveform record={scopedRecords[activeRecord]} />}
            </section>}
          </>
        )}
      </div>
    </div>
  )
}
