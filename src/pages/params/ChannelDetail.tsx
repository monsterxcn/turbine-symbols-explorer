import { useMemo } from 'react'
import type { Channel, SymbolsDoc } from '../../types'
import { CHANNEL_GROUPS, channelDescription, channelZh } from '../../lib/channels'
import { channelGroup, channelGroupPrefix } from '../../lib/channelTypes'
import { buildAlarmImpact, buildTrace } from '../../lib/trace'
import { goto } from '../../lib/router'
import { SignalTrace } from '../../components/SignalTrace'
import { ImpactTree } from '../../components/ImpactTree'
import { detailRows } from './detailRows'

interface Props {
  doc: SymbolsDoc
  name: string
  channel: Channel
  /** 返回按钮的去处与说明；默认回到该变量所在的参数分组列表 */
  onBack?: () => void
  backLabel?: string
}

export function ChannelDetail({ doc, name, channel, onBack, backLabel }: Props) {
  const group = channelGroup(name)
  const meta = CHANNEL_GROUPS.find((item) => item.key === group)!
  const description = channelDescription(channel)
  const rows = useMemo(() => detailRows(channel, doc), [channel, doc])
  const alarmTrace = useMemo(() => (group === 'alarm' ? buildTrace(doc, name) : null), [doc, group, name])
  const impact = useMemo(() => (group !== 'alarm' ? buildAlarmImpact(doc, name) : null), [doc, group, name])

  return (
    <div className="param-detail-wrap">
      <div className="param-detail-head">
        <button
          className="param-back"
          onClick={onBack ?? (() => goto('params', channelGroupPrefix(group)))}
          aria-label={backLabel ?? `返回${meta.zh}列表`}
        >
          ←
        </button>
        <span className={`tt-kind k-${group === 'input' || group === 'output' ? 'raw' : group === 'calcInput' || group === 'calcOutput' ? 'calc' : group}`}>
          {meta.zh}
        </span>
        <div className="param-title">
          <h2>{name}</h2>
          {channelZh(channel) && <span>{channelZh(channel)}</span>}
        </div>
      </div>

      {(description.zh || description.en) && (
        <section className="param-description">
          <h3>描述 <span>Description</span></h3>
          {description.zh && <p className="zh">{description.zh}</p>}
          {description.en && <p>{description.en}</p>}
        </section>
      )}

      <div className="param-property-wrap">
        <table className="param-property-table">
          <thead><tr><th>属性</th><th>值</th><th>值的含义</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th><span>{row.label}</span>{row.en && <small>{row.en}</small>}</th>
                <td>{row.value}</td>
                <td className="meaning">{row.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {alarmTrace && (
        <section className="param-relation-section">
          <h3>信号溯源 <span>Signal Trace</span></h3>
          <SignalTrace root={alarmTrace} doc={doc} />
        </section>
      )}
      {impact && impact.children.length > 0 && (
        <section className="param-relation-section impact-section">
          <h3>报警影响路径 <span>Alarm Impact Paths</span></h3>
          <p className="relation-note">从当前变量向右展示最终到达报警的因果链；箭头标注下游变量的计算方式，并列参与计算的其他输入默认收为小点，悬停后展开。</p>
          <ImpactTree root={impact} doc={doc} />
        </section>
      )}
    </div>
  )
}
