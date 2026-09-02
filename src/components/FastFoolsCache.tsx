import { useMemo, useState } from 'react'
import {
  buildFastFoolsPointAvailabilityCatalog,
  mergeFastFoolsQliFiles,
  type FastFoolsHistoryFile,
  type FastFoolsPointAvailability,
  type FastFoolsPointAvailabilityEntry,
  type FastFoolsQliFile,
} from '../diagnostics/history'

const MAX_ROWS = 120

type CacheView = 'catalog' | 'definitions' | 'historized' | 'values' | 'turbines'

const AVAILABILITY_LABEL: Record<FastFoolsPointAvailability, string> = {
  'actual-export': '本机实际 CSV 导出',
  'cached-values': 'QLI 缓存有值',
  'historized-point': '数据清单历史点',
  'definition-only': '仅全局点定义',
}

function catalogEvidence(entry: FastFoolsPointAvailabilityEntry): string {
  if (entry.availability === 'actual-export') {
    const first = entry.exports[0]!
    return `${first.relativePath} · ${first.valueCount.toLocaleString()} 个时间点 · ${first.startTime.original} → ${first.endTime.original}`
  }
  if (entry.availability === 'cached-values') {
    const first = entry.cachedValues[0]!
    return `${first.relativePath} · ${first.group} · ${first.valueCount.toLocaleString()} 个缓存值 · ${first.startTime.original} → ${first.endTime.original}`
  }
  if (entry.availability === 'historized-point') {
    const first = entry.historicalListings[0]!
    return `${first.relativePath}${first.sourceRow == null ? '' : ` 第 ${first.sourceRow} 行`} · ${entry.groups.join('、')}`
  }
  const first = entry.definitions[0]
  return `${first?.relativePath ?? 'QLI 缓存'}${first?.sourceRow == null ? '' : ` 第 ${first.sourceRow} 行`} · 未见同一导入集的历史清单或实际值`
}

export function QliCachePanel({
  files,
  historyFiles = [],
}: {
  files: FastFoolsQliFile[]
  historyFiles?: FastFoolsHistoryFile[]
}) {
  const [query, setQuery] = useState('')
  const [view, setView] = useState<CacheView>('catalog')
  const index = useMemo(() => mergeFastFoolsQliFiles(files), [files])
  const catalog = useMemo(() => buildFastFoolsPointAvailabilityCatalog(historyFiles, files), [files, historyFiles])
  const needle = query.trim().toLocaleLowerCase()
  const views = useMemo(() => ([
    { id: 'catalog' as const, label: '点位能力目录', count: catalog.entries.length },
    { id: 'definitions' as const, label: '全局点定义', count: index.pointDescriptions.length },
    { id: 'historized' as const, label: '已归档点', count: index.historizedPoints.length },
    { id: 'values' as const, label: '实际缓存值', count: index.historySeries.reduce((sum, series) => sum + series.values.length, 0) },
    { id: 'turbines' as const, label: '缓存风机目录', count: index.turbines.length },
  ]).filter((item) => item.count > 0), [catalog.entries.length, index])
  const activeView = views.some((item) => item.id === view) ? view : views[0]?.id ?? 'catalog'
  const activeLabel = views.find((item) => item.id === activeView)?.label ?? '当前缓存'
  const definitions = useMemo(() => index.pointDescriptions.filter((point) => (
    !needle || `${point.name} ${point.description}`.toLocaleLowerCase().includes(needle)
  )), [index.pointDescriptions, needle])
  const historized = useMemo(() => index.historizedPoints.filter((point) => (
    !needle || `${point.group} ${point.name}`.toLocaleLowerCase().includes(needle)
  )), [index.historizedPoints, needle])
  const series = useMemo(() => index.historySeries.filter((item) => (
    !needle || `${item.group} ${item.pointName}`.toLocaleLowerCase().includes(needle)
  )), [index.historySeries, needle])
  const turbines = useMemo(() => index.turbines.filter((entry) => (
    !needle || `${entry.turbine} ${entry.controllerInstance} ${entry.stationName}`.toLocaleLowerCase().includes(needle)
  )), [index.turbines, needle])
  const catalogEntries = useMemo(() => catalog.entries.filter((entry) => (
    !needle || [
      entry.pointName,
      entry.descriptions.join(' '),
      entry.groups.join(' '),
      entry.controllerInstances.join(' '),
      entry.turbines.join(' '),
      entry.exports.map((item) => item.relativePath).join(' '),
      entry.cachedValues.map((item) => item.relativePath).join(' '),
    ].join(' ').toLocaleLowerCase().includes(needle)
  )), [catalog.entries, needle])
  const filteredCount = activeView === 'catalog'
    ? catalogEntries.length
    : activeView === 'definitions'
    ? definitions.length
    : activeView === 'historized'
      ? historized.length
      : activeView === 'values'
        ? series.length
        : turbines.length
  const placeholder = activeView === 'catalog'
    ? '按点名、中文说明、分组、风机或来源检索'
    : activeView === 'definitions'
    ? '按点名或中文说明检索'
    : activeView === 'historized'
      ? '按历史分组或点名检索'
      : activeView === 'values'
        ? '按缓存分组或点名检索'
        : '按风机号或控制器实例检索'
  const totalCachedRows = index.historySeries.reduce((sum, item) => sum + item.values.length, 0)
  const actualExported = catalog.entries.filter((entry) => entry.availability === 'actual-export').length
  const cachedOnly = catalog.entries.filter((entry) => entry.availability === 'cached-values').length

  return <section className="history-qli-panel">
    <header>
      <div><b>FastFools 本机点位证据</b><span>点位能力目录 · 按本机文件证据分级，不把定义或缓存误报为当前可导出</span></div>
      <em>{files.length.toLocaleString()} 个 QLI 文件</em>
    </header>
    <div className="history-qli-stats">
      <span><b>{index.groups.length}</b>历史分组</span>
      <span><b>{index.pointDescriptions.length.toLocaleString()}</b>全局点定义</span>
      <span><b>{index.historizedPoints.length.toLocaleString()}</b>已归档点</span>
      <span><b>{totalCachedRows.toLocaleString()}</b>实际缓存值</span>
      <span><b>{actualExported.toLocaleString()}</b>实际 CSV 导出点</span>
      <span><b>{cachedOnly.toLocaleString()}</b>仅缓存有值点</span>
      <span><b>{index.turbines.length.toLocaleString()}</b>缓存风机</span>
    </div>
    <div className="history-qli-tabs" role="tablist" aria-label="FastFools 缓存分类">
      {views.map((item) => <button
        key={item.id}
        type="button"
        role="tab"
        aria-selected={activeView === item.id}
        className={activeView === item.id ? 'selected' : ''}
        onClick={() => setView(item.id)}
      >{item.label} <b>{item.count.toLocaleString()}</b></button>)}
    </div>
    <div className="history-qli-toolbar">
      <input
        type="search"
        value={query}
        placeholder={placeholder}
        aria-label={`检索 ${activeLabel}`}
        onChange={(event) => setQuery(event.target.value)}
      />
      <span>匹配 {filteredCount.toLocaleString()} 项</span>
    </div>
    <div className="history-qli-list" role="tabpanel" aria-label={activeLabel}>
      {activeView === 'catalog' && catalogEntries.slice(0, MAX_ROWS).map((entry) => <article key={entry.pointName}>
        <div>
          <b>{entry.descriptions[0] || entry.pointName}</b>
          <code>{entry.pointName}{entry.controllerInstances.length ? ` · ${entry.controllerInstances.join('、')}` : ''}{entry.turbines.length ? ` · ${entry.turbines.join('、')}` : ''}</code>
        </div>
        <span className={`availability-${entry.availability}`}>{AVAILABILITY_LABEL[entry.availability]}</span>
        <small>{catalogEvidence(entry)}</small>
      </article>)}
      {activeView === 'definitions' && definitions.slice(0, MAX_ROWS).map((point) => <article key={point.name}>
        <div><b>{point.description || point.name}</b><code>{point.name}</code></div>
        <span className="definition-only">仅为点定义</span>
      </article>)}
      {activeView === 'historized' && historized.slice(0, MAX_ROWS).map((point) => <article key={`${point.group}\u0000${point.name}`}>
        <div><b>{point.name}</b><code>{point.group}</code></div>
        <span className="historized">已归档</span>
      </article>)}
      {activeView === 'values' && series.slice(0, MAX_ROWS).map((item) => <article key={`${item.group}\u0000${item.pointName}`}>
        <div><b>{item.pointName}</b><code>{item.group}</code></div>
        <span className="cached-values">实际缓存值</span>
        <small>{item.values.length.toLocaleString()} 个值 · {item.startTime.original} → {item.endTime.original}</small>
      </article>)}
      {activeView === 'turbines' && turbines.slice(0, MAX_ROWS).map((entry) => <article key={`${entry.stationName}\u0000${entry.turbine}`}>
        <div><b>{entry.turbine}</b><code>{entry.stationName} · {entry.controllerInstance}</code></div>
        <span className="turbine-directory">缓存风机目录</span>
      </article>)}
      {!filteredCount && <p className="history-qli-empty">没有匹配的{activeLabel}。</p>}
      {filteredCount > MAX_ROWS && <p className="history-qli-more">仅显示前 {MAX_ROWS} 个匹配项；缩小关键词可继续查找。目录不会修改原始 QLI 文件。</p>}
    </div>
    <p className="history-qli-boundary">“本机实际 CSV 导出”只表示导入文件曾成功导出该点；“QLI 缓存有值”只表示本机缓存保存过返回值；“数据清单历史点”只表示所选分组的清单包含该点；“仅全局点定义”不证明可导出。任何级别都不代表当前服务器、风机或账号仍可导出该点。</p>
  </section>
}
