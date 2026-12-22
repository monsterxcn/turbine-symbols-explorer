import { useMemo } from 'react'
import type { SymbolsDoc } from '../types'
import { traceGraphModel, type TraceNode } from '../lib/trace'
import { useSettings } from '../lib/settings'
import { ImpactTree } from './ImpactTree'
import { TraceTree } from './TraceTree'

/**
 * 报警信号溯源：按系统配置“报警逻辑溯源布局”显示为折叠式列表（报警在上、逐级展开上游），
 * 或与“报警影响路径”同一套因果图（上游在左、箭头最终指向最右侧的报警）。
 */
export function SignalTrace({ root, doc }: { root: TraceNode; doc: SymbolsDoc }) {
  const { traceLayout } = useSettings()
  const graph = useMemo(() => traceGraphModel(root), [root])
  if (traceLayout === 'collapse') return <TraceTree root={root} doc={doc} />
  if (root.children.length === 0) {
    return <p className="ss-desc">触发条件未引用其他通道，无可溯源的上游信号。</p>
  }
  return (
    <>
      <p className="relation-note">从上游输入与参数开始向右展示到达当前报警的因果链；箭头标注下游变量的计算方式。</p>
      <ImpactTree root={graph} doc={doc} mode="trace" />
    </>
  )
}
