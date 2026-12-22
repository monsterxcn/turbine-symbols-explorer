import type { SymbolsDoc } from '../types'
import type { TraceNode } from '../lib/trace'
import { useSettings } from '../lib/settings'
import { TraceFlow } from './TraceFlow'
import { TraceTree } from './TraceTree'

/**
 * 报警信号溯源：按系统配置“报警逻辑溯源布局”显示为折叠式列表（报警在上、逐级展开上游）
 * 或从左到右的树状图（上游在左、箭头最终指向报警）。
 */
export function SignalTrace({ root, doc, compact = false }: { root: TraceNode; doc: SymbolsDoc; compact?: boolean }) {
  const { traceLayout } = useSettings()
  if (traceLayout === 'collapse') return <TraceTree root={root} doc={doc} />
  return (
    <>
      {root.children.length > 0 && (
        <p className="relation-note">
          从上游输入与参数开始，向右逐级汇入，箭头最终指向{compact ? '本' : '当前'}报警；悬停节点左侧的圆点查看计算表达式；可拖动、缩放或全屏查看。
        </p>
      )}
      <TraceFlow root={root} doc={doc} compact={compact} />
    </>
  )
}
