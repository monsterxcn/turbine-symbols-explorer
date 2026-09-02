import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ClockOffsets,
  TimelineCategory,
  UnifiedTimeline,
} from '../diagnostics/timeline'
import { timelineWarningKey } from '../diagnostics/timelineWarning'

interface EvidenceTimelineProps {
  timeline: UnifiedTimeline
  offsets: ClockOffsets
  onOffsetsChange: (offsets: ClockOffsets) => void
}

const PAGE_SIZE = 200
const MAX_SOURCE_CONTROLS = 100

const CATEGORY_LABEL: Record<TimelineCategory, string> = {
  'fault-marker': '故障标记',
  alarm: '报警事件',
  state: '状态变化',
  measurement: '测量样本',
}

const KIND_LABEL: Record<string, string> = {
  'scada-before-fault': 'SCADA',
  'bachmann-alarm': '主控报警',
  'bachmann-state': '主控状态',
  'bachmann-pitch': '变桨',
  'bachmann-trip': 'Trip',
  'bachmann-stats': 'Stats',
  'observer-fault': 'Observer',
  'history-export': '历史趋势',
}

function timeText(value: string | undefined): string {
  return value ? value.replace('T', ' ') : '—'
}

function precisionText(precisionMs: number | undefined): string {
  if (precisionMs === 60_000) return '时间精度：分钟'
  if (precisionMs === 1_000) return '时间精度：秒'
  return `时间精度：${precisionMs ?? '?'} ms`
}

function displayResolutionText(precisionMs: number | undefined, displayResolutionMs: number | undefined): string {
  if (displayResolutionMs == null || displayResolutionMs >= (precisionMs ?? displayResolutionMs)) return ''
  return ` · 样本位置分辨率：${displayResolutionMs} ms`
}

function offsetSeconds(milliseconds: number | undefined): string {
  return String((milliseconds ?? 0) / 1_000)
}

function inputOffset(value: string): number | undefined {
  if (value.trim() === '') return 0
  const seconds = Number(value)
  return Number.isFinite(seconds) && Math.abs(seconds) <= 7 * 24 * 60 * 60
    ? Math.round(seconds * 1_000)
    : undefined
}

function OffsetInput({
  value,
  label,
  onChange,
}: {
  value: number | undefined
  label: string
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(() => offsetSeconds(value))
  useEffect(() => setDraft(offsetSeconds(value)), [value])
  const parsed = inputOffset(draft)
  return <label className={parsed == null ? 'invalid' : ''}>
    <span>{label}</span>
    <div><input
      type="number"
      step="0.001"
      value={draft}
      aria-label={`${label}时钟偏移秒数`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (parsed == null) setDraft(offsetSeconds(value))
        else onChange(parsed)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && parsed != null) {
          onChange(parsed)
          event.currentTarget.blur()
        }
      }}
    /><b>秒</b></div>
  </label>
}

export function EvidenceTimeline({ timeline, offsets, onOffsetsChange }: EvidenceTimelineProps) {
  const [selectedSources, setSelectedSources] = useState(() => new Set(timeline.sources.map((source) => source.id)))
  const knownSources = useRef(new Set(timeline.sources.map((source) => source.id)))
  const [categories, setCategories] = useState<Set<TimelineCategory>>(
    () => new Set(['fault-marker', 'alarm', 'state']),
  )
  const [query, setQuery] = useState('')
  const [sourceQuery, setSourceQuery] = useState('')
  const [page, setPage] = useState(0)

  useEffect(() => {
    const added = timeline.sources.filter((source) => !knownSources.current.has(source.id))
    if (!added.length) return
    for (const source of added) knownSources.current.add(source.id)
    setSelectedSources((current) => new Set([...current, ...added.map((source) => source.id)]))
  }, [timeline.sources])

  const deviceGroups = useMemo(() => {
    const groups = new Map<string, { label: string; count: number }>()
    for (const source of timeline.sources) {
      if (!source.deviceKey) continue
      const previous = groups.get(source.deviceKey)
      groups.set(source.deviceKey, {
        label: source.device || source.deviceKey,
        count: (previous?.count ?? 0) + 1,
      })
    }
    return [...groups.entries()]
  }, [timeline.sources])
  const matchingSources = useMemo(() => {
    const needle = sourceQuery.trim().toLocaleLowerCase('zh-CN')
    return timeline.sources.filter((source) => !needle || `${source.name} ${source.relativePath} ${source.kind} ${source.device ?? ''}`.toLocaleLowerCase('zh-CN').includes(needle))
  }, [sourceQuery, timeline.sources])
  const visibleSources = matchingSources.slice(0, MAX_SOURCE_CONTROLS)

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return timeline.items.filter((item) =>
      selectedSources.has(item.source.sourceId) && categories.has(item.category) &&
      (!needle || `${item.label} ${item.detail ?? ''} ${item.signal ?? ''} ${item.originalName ?? ''} ${item.source.fileName}`.toLocaleLowerCase().includes(needle)),
    )
  }, [categories, query, selectedSources, timeline.items])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pages - 1)
  const shown = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  const compactedEvidenceCount = timeline.totalEvidenceCount - timeline.expandedEvidenceCount

  const toggleSource = (sourceId: string) => {
    setPage(0)
    setSelectedSources((current) => {
      const next = new Set(current)
      if (next.has(sourceId)) next.delete(sourceId)
      else next.add(sourceId)
      return next
    })
  }
  const toggleCategory = (category: TimelineCategory) => {
    setPage(0)
    setCategories((current) => {
      const next = new Set(current)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })
  }
  const setMatchingSources = (checked: boolean) => {
    setPage(0)
    setSelectedSources((current) => {
      const next = new Set(current)
      for (const source of matchingSources) {
        if (checked) next.add(source.id)
        else next.delete(source.id)
      }
      return next
    })
  }
  const changeSourceOffset = (sourceId: string, value: number) => onOffsetsChange({
    ...offsets,
    sources: { ...offsets.sources, [sourceId]: value },
  })
  const changeDeviceOffset = (deviceKey: string, value: number) => onOffsetsChange({
    ...offsets,
    devices: { ...offsets.devices, [deviceKey]: value },
  })

  return <section className="diag-timeline">
    <header>
      <div><b>统一证据时间线</b><span>Unified evidence timeline · 原始时间永不被时钟校正覆盖</span></div>
      <em className="timeline-count" aria-label={`共 ${timeline.totalEvidenceCount.toLocaleString()} 条证据，已展开 ${timeline.expandedEvidenceCount.toLocaleString()} 条`}>
        <b>{timeline.totalEvidenceCount.toLocaleString()}</b><small>条证据</small>
        {compactedEvidenceCount > 0 && <small>{timeline.expandedEvidenceCount.toLocaleString()} 条已展开</small>}
      </em>
    </header>

    {timeline.warnings.length > 0 && <div className="timeline-warnings">
      {timeline.warnings.map((warning) => <p className={warning.severity} key={timelineWarningKey(warning)}>
        <b>{warning.severity === 'error' ? '隔离' : warning.severity === 'warning' ? '注意' : '校正'}</b>
        <span>{warning.message}</span>
      </p>)}
    </div>}

    <div className="timeline-source-tools">
      <input type="search" value={sourceQuery} onChange={(event) => setSourceQuery(event.target.value)} placeholder="筛选来源名、路径、类型或设备" aria-label="筛选时间线来源控件" />
      <span>显示 {visibleSources.length} / {matchingSources.length} · 总计 {timeline.sources.length}</span>
      <button onClick={() => setMatchingSources(true)}>选中匹配来源</button>
      <button onClick={() => setMatchingSources(false)}>取消匹配来源</button>
      {matchingSources.length > MAX_SOURCE_CONTROLS && <small>为保持页面流畅，仅渲染前 {MAX_SOURCE_CONTROLS} 个匹配来源；继续输入可定位其余来源。</small>}
    </div>
    <div className="timeline-source-filter" aria-label="时间线来源筛选">
      {visibleSources.map((source) => <label className={!source.automaticOrderEligible ? 'unsafe' : ''} key={source.id}>
        <input
          type="checkbox"
          checked={selectedSources.has(source.id)}
          onChange={() => toggleSource(source.id)}
        />
        <span><b>{KIND_LABEL[source.kind] || source.kind}</b><small>{source.name}</small></span>
        <em>{source.itemCount.toLocaleString()}</em>
      </label>)}
    </div>

    <details className="timeline-offsets">
      <summary>校正设备时钟偏差 <span>只影响调整后时间，不修改原始证据</span></summary>
      <p>先设置设备组偏移；如某一个文件还有额外偏差，再设置文件偏移。两者相加，正数表示将该时钟向后移动。</p>
      {deviceGroups.length > 0 && <div className="timeline-offset-group">
        <b>设备组</b>
        <div>{deviceGroups.map(([key, group]) => <OffsetInput
          key={key}
          label={`${group.label} · ${group.count} 文件`}
          value={offsets.devices?.[key]}
          onChange={(value) => changeDeviceOffset(key, value)}
        />)}</div>
      </div>}
      <div className="timeline-offset-group">
        <b>单个来源附加偏移</b>
        <div>{visibleSources.map((source) => <OffsetInput
          key={source.id}
          label={`${KIND_LABEL[source.kind] || source.kind} · ${source.name}`}
          value={offsets.sources?.[source.id]}
          onChange={(value) => changeSourceOffset(source.id, value)}
        />)}</div>
        {matchingSources.length > visibleSources.length && <small>单文件校时同样只显示当前前 {visibleSources.length} 个匹配来源；请继续缩小来源筛选。</small>}
      </div>
    </details>

    <div className="timeline-toolbar">
      <div>{(Object.keys(CATEGORY_LABEL) as TimelineCategory[]).map((category) => <label key={category}>
        <input type="checkbox" checked={categories.has(category)} onChange={() => toggleCategory(category)} />
        <span>{CATEGORY_LABEL[category]}</span>
      </label>)}</div>
      <input
        type="search"
        value={query}
        placeholder="筛信号、报警、状态或文件"
        aria-label="筛选时间线"
        onChange={(event) => { setQuery(event.target.value); setPage(0) }}
      />
      <span>显示 {filtered.length.toLocaleString()} 条{compactedEvidenceCount > 0 ? ` · ${compactedEvidenceCount.toLocaleString()} 条测量已压缩` : ''}</span>
    </div>

    {compactedEvidenceCount > 0 && <p className="timeline-compacted-note">
      大型测量来源只在这里保留样本数量和原始 TypedArray，未生成海量表格行；原始数据没有丢失，请在对应的 SCADA、历史趋势或录波面板查看趋势或按信号分析。
    </p>}

    <div className="timeline-table-wrap">
      <table>
        <thead><tr><th>调整后时间</th><th>原始墙上时间</th><th>来源</th><th>证据</th><th>值 / 质量</th><th>原始位置</th></tr></thead>
        <tbody>{shown.length ? shown.map((entry) => <tr className={`timeline-${entry.category} ${entry.automaticOrderEligible ? '' : 'unsafe'}`} key={entry.id}>
          <td><time>{timeText(entry.time?.normalized)}</time>{entry.time?.clockOffsetMs ? <small>偏移 {entry.time.clockOffsetMs > 0 ? '+' : ''}{entry.time.clockOffsetMs / 1_000}s</small> : <small>未校正</small>}</td>
          <td><time>{timeText(entry.time?.original)}</time><small>{precisionText(entry.time?.precisionMs)}{displayResolutionText(entry.time?.precisionMs, entry.time?.displayResolutionMs)}{entry.samplePeriodMs ? ` · 采样 ${entry.samplePeriodMs} ms` : ''}</small></td>
          <td><b>{KIND_LABEL[entry.sourceKind] || entry.sourceKind}</b><small title={entry.source.fileName}>{entry.source.fileName}</small></td>
          <td><span className={`timeline-kind ${entry.category}`}>{CATEGORY_LABEL[entry.category]}</span><b>{entry.label}</b>{entry.detail && <small>{entry.detail}</small>}{entry.coincidentCount > 1 && <em>同刻 {entry.coincidentCount} 条，不代表因果顺序</em>}</td>
          <td>{entry.engineeringValue != null && <code>{String(entry.engineeringValue)}{entry.unit ? ` ${entry.unit}` : ''}</code>}{entry.qualities.map((quality, index) => <small className={quality.severity} key={`${quality.code}-${index}`}>{quality.message}</small>)}</td>
          <td><code>{entry.source.locator || '—'}</code>{!entry.automaticOrderEligible && <small className="error">内部时间回退，仅按原文件顺序</small>}</td>
        </tr>) : <tr><td className="timeline-empty" colSpan={6}>当前筛选下没有可显示证据。测量样本默认关闭，可在上方启用。</td></tr>}</tbody>
      </table>
    </div>
    {pages > 1 && <div className="timeline-pager">
      <button disabled={safePage === 0} onClick={() => setPage(Math.max(0, safePage - 1))}>上一页</button>
      <span>{safePage + 1} / {pages} · 每页 {PAGE_SIZE} 条</span>
      <button disabled={safePage >= pages - 1} onClick={() => setPage(Math.min(pages - 1, safePage + 1))}>下一页</button>
    </div>}
    <p className="timeline-boundary">时间线用于对齐证据，不自动把最早一条记录判为根因。分钟级同刻、设备时钟偏差、环形缓冲回退和不同故障批次仍需结合原文件判断。</p>
  </section>
}
