import { useMemo } from 'react'
import type { Channel } from '../../../types'
import {
  CHANGE_KIND_ZH,
  changeItemZh,
  fieldMeta,
  tokenDiff,
  TRANSITION_FIELD_ZH,
  type ChangeKind,
  type ChannelDiff,
  type DiffPart,
  type FieldCategory,
  type FieldChange,
  type TransitionDiff,
} from '../../../lib/versionDiff'

export function KindBadge({ kind }: { kind: ChangeKind }) {
  return <span className={`vd-kind vd-kind-${kind}`}>{CHANGE_KIND_ZH[kind]}</span>
}

/** 词元对比的一侧：基准侧显示删除部分，对比侧显示新增部分 */
function DiffSide({ parts, side }: { parts: DiffPart[]; side: 'before' | 'after' }) {
  const hidden = side === 'before' ? 'ins' : 'del'
  const visible = parts.filter((part) => part.op !== hidden)
  if (!visible.some((part) => part.text)) return <span className="vd-empty">（空）</span>
  return (
    <>
      {visible.map((part, index) =>
        part.op === 'same' ? <span key={index}>{part.text}</span> : <mark key={index} className={`vd-${part.op}`}>{part.text}</mark>,
      )}
    </>
  )
}

function FieldChangeRow({ change, label, sub, code }: { change: FieldChange; label: string; sub?: string; code?: boolean }) {
  const parts = useMemo(() => tokenDiff(change.before, change.after), [change])
  return (
    <div className={`vd-field${code ? ' code' : ''}`}>
      <div className="vd-field-label">
        {label}
        {sub && <small>{sub}</small>}
      </div>
      <div className="vd-field-before" data-side="基准">
        <DiffSide parts={parts} side="before" />
      </div>
      <div className="vd-field-after" data-side="对比">
        <DiffSide parts={parts} side="after" />
      </div>
    </div>
  )
}

/** 新增 / 删除的通道：列出几项关键字段 */
function ChannelBrief({ channel }: { channel: Channel }) {
  const rows = Object.keys(channel)
    .map((key) => ({ key, meta: fieldMeta(key), value: channel[key] }))
    .filter((row) => row.value && row.meta.category !== 'doc' && row.meta.category !== 'io' && row.meta.zh !== row.key)
    .slice(0, 4)
  if (!rows.length) return null
  return (
    <dl className="vd-brief">
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.meta.zh}</dt>
          <dd className={row.meta.code ? 'code' : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

interface ChannelItemProps {
  item: ChannelDiff
  alarm: boolean
  categories: ReadonlySet<FieldCategory>
  /** 当前数据源中的详情链接（基准或对比之一为当前数据源且该通道存在时） */
  href: string | null
}

export function ChannelDiffItem({ item, alarm, categories, href }: ChannelItemProps) {
  const fields = item.fields.filter((change) => categories.has(fieldMeta(change.field).category))
  const zh = changeItemZh(item, alarm)
  return (
    <li className={`vd-item vd-${item.kind}`}>
      <div className="vd-item-head">
        <KindBadge kind={item.kind} />
        <code className="vd-name">{item.name}</code>
        {zh && zh !== item.name && <span className="vd-zh">{zh}</span>}
        {href && (
          <a className="vd-open" href={href}>
            查看详情
          </a>
        )}
      </div>
      {item.kind === 'changed' ? (
        <div className="vd-fields">
          {fields.map((change) => {
            const meta = fieldMeta(change.field)
            return <FieldChangeRow key={change.field} change={change} label={meta.zh} sub={change.field} code={meta.code} />
          })}
        </div>
      ) : (
        <ChannelBrief channel={(item.after ?? item.before)!} />
      )}
    </li>
  )
}

export function TransitionDiffItem({ item, href }: { item: TransitionDiff; href: string | null }) {
  const rows = item.kind === 'removed' ? item.before : item.after
  const action = item.next === 'Action'
  return (
    <li className={`vd-item vd-${item.kind}`}>
      <div className="vd-item-head">
        <KindBadge kind={item.kind} />
        <code className="vd-name">
          {item.state}
          <span className="vd-arrow" aria-label={action ? '的进入动作' : '转到'}>
            {action ? ' · ' : ' → '}
          </span>
          {action ? '进入动作' : item.next}
        </code>
        {href && (
          <a className="vd-open" href={href}>
            查看状态
          </a>
        )}
      </div>
      {item.kind === 'changed' ? (
        <div className="vd-fields">
          {item.fields.map((change) => (
            <FieldChangeRow
              key={change.field}
              change={change}
              label={action && change.field === 'condition' ? '进入动作' : TRANSITION_FIELD_ZH[change.field] ?? change.field}
              code={change.field === 'condition'}
            />
          ))}
        </div>
      ) : (
        <dl className="vd-brief">
          {rows.map((row, index) => (
            <div key={index}>
              <dt>{action ? '进入动作' : '转换条件'}</dt>
              <dd className="code">{row.condition || '—'}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}
