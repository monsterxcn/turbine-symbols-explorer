import { useMemo, useState } from 'react'
import type { DiagnosticCaseGroup } from '../diagnostics/caseGrouping'

const COMPACT_CASE_THRESHOLD = 30

function confidenceLabel(confidence: DiagnosticCaseGroup['confidence']): string {
  return confidence === 'high' ? '高' : confidence === 'medium' ? '中' : '低'
}

function timeRange(group: DiagnosticCaseGroup): string {
  if (group.anchorStartMs == null) return '时间未确认'
  const display = (value: number) => new Date(value).toISOString().slice(0, 19).replace('T', ' ')
  if (group.anchorEndMs == null || group.anchorEndMs === group.anchorStartMs) return display(group.anchorStartMs)
  return `${display(group.anchorStartMs)} – ${display(group.anchorEndMs)}`
}

function sourceCount(group: DiagnosticCaseGroup): number {
  return group.relativePaths.length + group.supportingRelativePaths.length
}

export interface DiagnosticCasePickerProps {
  groups: DiagnosticCaseGroup[]
  activeCase: DiagnosticCaseGroup
  onChange: (caseId: string) => void
}

export function DiagnosticCasePicker({ groups, activeCase, onChange }: DiagnosticCasePickerProps) {
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase('zh-CN')
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups
    return groups.filter((group) => [
      group.label,
      group.turbine,
      ...group.relativePaths,
      ...group.supportingRelativePaths,
    ].filter(Boolean).join('\n').toLocaleLowerCase('zh-CN').includes(normalizedQuery))
  }, [groups, normalizedQuery])
  const matchingGroups = filteredGroups.some((group) => group.id === activeCase.id)
    ? filteredGroups
    : [activeCase, ...filteredGroups]
  const activeIndex = Math.max(0, groups.findIndex((group) => group.id === activeCase.id))

  return <section className="diag-case-picker" aria-label="选择当前诊断案例">
    <header><div><b>当前诊断案例</b><span>可靠记录时间优先于资料目录，单个案例的锚点跨度不超过五分钟</span></div><em>{groups.length} 个案例</em></header>
    {groups.length <= COMPACT_CASE_THRESHOLD
      ? <div className="diag-case-tabs" role="tablist">{groups.map((group) => <button
          key={group.id}
          role="tab"
          aria-selected={activeCase.id === group.id}
          className={activeCase.id === group.id ? 'active' : ''}
          onClick={() => onChange(group.id)}
        ><b>{group.label}</b><small>{sourceCount(group)} 个来源 · {confidenceLabel(group.confidence)}置信归属</small></button>)}</div>
      : <div className="diag-case-compact">
          <label><span>筛选案例</span><input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入风机号、时间、文件名或路径"
          /></label>
          <label><span>选择案例</span><select
            aria-label="选择诊断案例"
            value={activeCase.id}
            onChange={(event) => onChange(event.target.value)}
          >{matchingGroups.map((group) => <option key={group.id} value={group.id}>
            {group.label} · {sourceCount(group)} 个来源 · {confidenceLabel(group.confidence)}置信
          </option>)}</select></label>
          <div className="diag-case-current" aria-live="polite">
            <b>第 {activeIndex + 1} / {groups.length} 个 · {activeCase.label}</b>
            <span>{timeRange(activeCase)} · {sourceCount(activeCase)} 个来源 · {confidenceLabel(activeCase.confidence)}置信归属</span>
          </div>
          <small>当前筛选匹配 {filteredGroups.length} 个案例；筛选不会删除底层案例。</small>
        </div>}
    <p>当前报告、时间线和数据面板只使用所选案例的来源。多时段目录中的无时间材料不会猜测归属，需补充可验证时间后再纳入。</p>
  </section>
}
