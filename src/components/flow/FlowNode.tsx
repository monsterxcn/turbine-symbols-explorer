import type { Channel, SymbolsDoc } from '../../types'
import type { ChannelKind } from '../../lib/channelTypes'
import { KIND_LABEL } from '../../lib/channelTypes'
import { channelZh } from '../../lib/channels'
import { gotoChannel } from '../../lib/channelNavigation'
import { TruncScroll } from '../TruncScroll'

interface Props {
  name: string
  kind: ChannelKind
  channel?: Channel
  x: number
  y: number
  root?: boolean
  cycle?: boolean
  truncated?: boolean
  doc: SymbolsDoc
}

/** 因果图中的变量徽标：类型 + 中英文名，点击跳转到变量详情 */
export function FlowNode({ name, kind, channel, x, y, root, cycle, truncated, doc }: Props) {
  const zh = channel ? channelZh(channel) : ''
  const label = KIND_LABEL[kind]
  return (
    <button
      className={`impact-node k-${kind} ${root ? 'root' : ''}`}
      style={{ left: x, top: y }}
      onClick={() => gotoChannel(name, doc)}
      title={name}
    >
      <span className="impact-kind">{label.zh}</span>
      <span className="impact-name">
        <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || name} />
        {zh && <TruncScroll className="sl-en" text={name} />}
      </span>
      {cycle && <span className="impact-flag">成环</span>}
      {truncated && <span className="impact-flag">截断</span>}
    </button>
  )
}
