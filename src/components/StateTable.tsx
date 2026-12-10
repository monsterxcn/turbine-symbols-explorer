import type { SymbolsDoc } from '../types'
import { categoryZh, stateZh } from '../lib/zh'
import { GROUP_COLOR, categoryGroup } from '../graph/model'
import { rowActivation } from '../lib/a11y'

interface Props {
  doc: SymbolsDoc
  machine: string
  lockedState: string | null
  onSelect: (state: string | null) => void
}

/**
 * 状态转换表：Canvas 状态图的可键盘操作替代视图（屏幕阅读器可读）。
 * 每行一个状态，Tab 聚焦、Enter 锁定并打开与图视图相同的详情侧栏。
 */
export function StateTable({ doc, machine, lockedState, onSelect }: Props) {
  const states = doc.states.get(machine) ?? []
  return (
    <div className="state-table-wrap" role="region" aria-label="状态转换表" tabIndex={-1}>
      <table className="state-table">
        <thead>
          <tr>
            <th>状态 <span className="en">State</span></th>
            <th>类别 <span className="en">Category</span></th>
            <th>转出至 <span className="en">Exits To</span></th>
            <th>转入自 <span className="en">Entered From</span></th>
          </tr>
        </thead>
        <tbody>
          {states.map((state) => {
            const zh = stateZh(state.name)
            const exits = [...new Set(state.outgoing.map((t) => t.next))]
            const entries = [...new Set(state.incoming.map((t) => t.state))]
            const active = lockedState === state.name
            return (
              <tr
                key={state.name}
                className={active ? 'active' : ''}
                aria-current={active ? 'true' : undefined}
                {...rowActivation(() => onSelect(active ? null : state.name))}
              >
                <td>
                  <span className="st-dot" style={{ background: GROUP_COLOR[categoryGroup(state.category)] }} aria-hidden />
                  <span className="st-zh">{zh || state.name}</span>
                  {zh && <span className="st-en">{state.name}</span>}
                  {state.isUniversal && <span className="st-tag">通配</span>}
                </td>
                <td className="st-cat">
                  {state.category ? (
                    <>
                      {categoryZh(state.category) || state.category}
                      <span className="st-en">{state.category}</span>
                    </>
                  ) : '—'}
                </td>
                <td className="st-list">{exits.length ? exits.map((name) => stateZh(name) || name).join('、') : '—'}</td>
                <td className="st-list">{entries.length ? entries.map((name) => stateZh(name) || name).join('、') : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
