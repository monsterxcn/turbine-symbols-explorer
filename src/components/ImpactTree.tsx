import type { SymbolsDoc } from '../types'
import { KIND_LABEL, type ImpactNode } from '../lib/trace'
import { channelZh } from '../lib/channels'
import { gotoChannel } from './Expr'
import { TruncScroll } from './TruncScroll'

function ImpactNodeView({ node, doc }: { node: ImpactNode; doc: SymbolsDoc }) {
  const channel = node.channel
  const zh = channel ? channelZh(channel) : ''
  const label = KIND_LABEL[node.kind]

  return (
    <div className="impact-branch">
      {node.children.length > 0 && (
        <div className="impact-children">
          {node.children.map((child, index) => (
            <ImpactNodeView key={`${child.name}-${index}`} node={child} doc={doc} />
          ))}
        </div>
      )}
      <button
        className={`impact-node k-${node.kind}`}
        onClick={() => gotoChannel(node.name, doc)}
        title={node.name}
      >
        <span className="impact-kind">{label.zh}</span>
        <span className="impact-name">
          <TruncScroll className={zh ? 'sl-zh' : 'sl-zh mono'} text={zh || node.name} />
          {zh && <TruncScroll className="sl-en" text={node.name} />}
        </span>
        {node.cycle && <span className="impact-flag">成环</span>}
        {node.truncated && <span className="impact-flag">截断</span>}
      </button>
    </div>
  )
}

export function ImpactTree({ root, doc }: { root: ImpactNode; doc: SymbolsDoc }) {
  if (root.children.length === 0) {
    return <p className="ss-desc">未找到由该原始输入继续传播并最终触发报警的路径。</p>
  }
  return (
    <div className="impact-tree-wrap">
      <div className="impact-tree">
        <ImpactNodeView node={root} doc={doc} />
      </div>
    </div>
  )
}
