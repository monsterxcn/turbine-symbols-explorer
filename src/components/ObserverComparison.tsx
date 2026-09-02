import { useEffect, useMemo, useState } from 'react'
import { observerBatchComparisons } from '../diagnostics/analysis'
import type { ObserverFaultRecord } from '../diagnostics/observer'

const PAGE_SIZE = 25

function value(value: number | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (Number.isInteger(value)) return String(value)
  if (Math.abs(value) >= 1_000) return value.toFixed(1)
  return value.toPrecision(6)
}

function baseName(path: string): string {
  return path.split(/[\\/]/).at(-1) || path
}

export function ObserverComparison({ records }: { records: ObserverFaultRecord[] }) {
  const groups = useMemo(() => observerBatchComparisons(records), [records])
  if (!groups.length) return null
  return <div className="observer-comparisons">
    <header><div><b>录波批量比较</b><span>只对齐同设备、同侧别、同通道地址；仅做描述统计</span></div></header>
    {groups.map((group) => <ObserverComparisonGroupView
      key={`${group.deviceId}-${group.side}`}
      group={group}
    />)}
    <p className="observer-comparison-boundary">触发值及最小/最大值只描述录波内容，不代表越限、保护定值或故障根因。不同设备 ID、AFE/INU 和不同侧别不会强行放进同一比较表。</p>
  </div>
}

function ObserverComparisonGroupView({ group }: {
  group: ReturnType<typeof observerBatchComparisons>[number]
}) {
  const [page, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(group.records.length / PAGE_SIZE))
  useEffect(() => {
    setPage((current) => Math.min(current, pageCount - 1))
  }, [pageCount])
  const visibleRecords = group.records.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return <section>
      <b>{group.deviceId} · {group.side === 'grid' ? '网侧' : '机侧'} · {group.records.length} 份录波</b>
      <p>共同通道 {group.channels.length} 个；定义不完全一致的通道按原始值比较，不显示猜测单位。</p>
      <div className="observer-comparison-table"><table>
        <thead><tr><th>录波</th><th>故障码 / 时间</th>{group.channels.map((channel) => <th key={channel.address} title={`${channel.addressHex} · ${channel.definitionVerified ? '定义一致' : '原始值模式'}`}><span>{channel.label}</span><small>{channel.addressHex} · {channel.definitionVerified ? channel.unit || '无单位' : '原始值'}</small></th>)}</tr></thead>
        <tbody>{visibleRecords.map((record) => <tr key={record.fileName}>
          <td><b>{record.turbine || '风机号未确认'}</b><small title={record.fileName}>{baseName(record.fileName)}</small></td>
          <td><code>{record.faultCodeHex}</code><small>{record.timestamp} · {record.samplePeriodMs} ms</small></td>
          {record.values.map((item, index) => <td key={group.channels[index].address}><b>{value(item.trigger)}</b><small>{value(item.minimum)} ~ {value(item.maximum)}</small></td>)}
        </tr>)}</tbody>
      </table></div>
      {pageCount > 1 && <div className="observer-comparison-pager" aria-label={`${group.deviceId} 比较分页`}>
        <span>显示 {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, group.records.length)} / {group.records.length}</span>
        <button disabled={page === 0} onClick={() => setPage((current) => current - 1)}>上一页</button>
        <b>第 {page + 1} / {pageCount} 页</b>
        <button disabled={page + 1 >= pageCount} onClick={() => setPage((current) => current + 1)}>下一页</button>
      </div>}
    </section>
}
