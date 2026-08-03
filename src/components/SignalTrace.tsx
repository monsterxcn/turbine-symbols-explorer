import type { SymbolsDoc } from '../types'
import type { TraceLayout } from '../lib/settings'
import type { TraceNode } from '../lib/trace'
import { traceGraphModel } from '../lib/traceGraph'
import { ImpactTree } from './ImpactTree'
import { TraceTree } from './TraceTree'

export function SignalTrace({
  root,
  doc,
  layout,
}: {
  root: TraceNode
  doc: SymbolsDoc
  layout: TraceLayout
}) {
  if (layout === 'collapse') return <TraceTree root={root} doc={doc} />
  if (root.children.length === 0) {
    return <p className="ss-desc">触发条件未引用其他通道，无可溯源的上游信号。</p>
  }
  return <ImpactTree root={traceGraphModel(root)} doc={doc} mode="trace" />
}
