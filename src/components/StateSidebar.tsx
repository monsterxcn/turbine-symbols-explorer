import { useMemo } from 'react'
import type { StateNode, SymbolsDoc } from '../types'
import { filtersOfState } from '../lib/parser'
import { categoryZh, composeZh, descZh, machineZh, responseZh, stateZh } from '../lib/zh'
import { formatCode } from '../lib/format'
import { IconClose } from './icons'
import { Expr } from './Expr'

interface Props {
  doc: SymbolsDoc
  machine: string
  stateName: string | null
  onClose: () => void
  onNavigate: (state: string) => void
}


function StateLink({
  name,
  onNavigate,
  plain,
}: {
  name: string
  onNavigate: (s: string) => void
  plain?: boolean
}) {
  const zh = stateZh(name)
  return (
    <button className={`state-link ${plain ? 'plain' : ''}`} onClick={() => onNavigate(name)}>
      <span className="sl-zh">{zh || name}</span>
      {zh && <span className="sl-en">{name}</span>}
    </button>
  )
}

/** 锁定状态的详细信息侧边栏 */
export function StateSidebar({ doc, machine, stateName, onClose, onNavigate }: Props) {
  const node: StateNode | undefined = stateName
    ? doc.stateIndex.get(machine)?.get(stateName)
    : undefined

  const filters = useMemo(() => (node ? filtersOfState(doc, node) : []), [doc, node])
  const descriptionZh = descZh(node?.descriptionEn)

  return (
    <>
      {node && (
        <button className="sidebar-dismiss" onClick={onClose} aria-label="关闭侧边栏" />
      )}
      <aside className={`state-sidebar ${node ? 'open' : ''}`} aria-hidden={!node}>
      {node && (
        <>
          <div className="ss-head">
            <div className="ssh-text">
              <h2 className="ssh-zh">{stateZh(node.name) || node.displayNameEn || node.name}</h2>
              <div className="ssh-en">{node.name}</div>
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="关闭侧边栏">
              <IconClose />
            </button>
          </div>

          <div className="ss-body">
            <div className="chip-row">
              <span className="chip tonal">
                {machineZh(node.machine)}
                <span className="chip-en">{node.machine}</span>
              </span>
              {node.category && (
                <span className="chip">
                  {categoryZh(node.category) || '分类'}
                  <span className="chip-en">{node.category}</span>
                </span>
              )}
              {node.isUniversal && <span className="chip">通配：任意状态均可触发</span>}
              {node.displayNameEn && <span className="chip">{node.displayNameEn}</span>}
            </div>

            {node.descriptionEn && (
              <section className="ss-section">
                <h3>
                  描述 <span className="en">Description</span>
                </h3>
                {descriptionZh && <p className="ss-desc zh">{descriptionZh}</p>}
                <p className="ss-desc">{node.descriptionEn}</p>
              </section>
            )}

            {(node.timeOut || node.timeParameter) && (
              <section className="ss-section">
                <h3>
                  超时 <span className="en">TimeOut</span>
                </h3>
                <div className="kv-row">
                  <span className="k">超时时长</span>
                  <span className="v">{node.timeOut ?? node.timeParameter}</span>
                </div>
                {node.timeOutConsequence && (
                  <div className="kv-row">
                    <span className="k">超时后果</span>
                    <span className="v">{responseZh(node.timeOutConsequence)}</span>
                  </div>
                )}
              </section>
            )}

            {node.entryAction && (
              <section className="ss-section">
                <h3>
                  状态动作 <span className="en">Action</span>
                </h3>
                <pre className="code-block">
                  <Expr code={formatCode(node.entryAction)} doc={doc} />
                </pre>
              </section>
            )}

            <section className="ss-section">
              <h3>
                出向转换 <span className="en">Outgoing</span>
                <span className="count">{node.outgoing.length} 条 · 按源表顺序判断</span>
              </h3>
              {node.outgoing.length === 0 && <p className="ss-desc">无出向转换（终态或仅由动作构成）</p>}
              {node.outgoing.map((t, i) => (
                <div className="trans-item" key={`${t.next}-${i}`}>
                  <div className="ti-route">
                    <span className="ti-arrow">当满足条件 → 转至</span>
                    <StateLink name={t.next} onNavigate={onNavigate} />
                  </div>
                  <pre className="code-block">
                    <Expr code={formatCode(t.condition)} doc={doc} />
                  </pre>
                  {(t.timeOut || t.timeOutConsequence || t.stateFilter) && (
                    <div className="ti-badges">
                      {t.stateFilter && (
                        <span className="badge" title="该转换仅在此状态过滤器范围内有效">限 {t.stateFilter}</span>
                      )}
                      {t.timeOut && <span className="badge">超时 {t.timeOut}</span>}
                      {t.timeOutConsequence && (
                        <span className="badge">超时后果 {responseZh(t.timeOutConsequence)}</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </section>

            <section className="ss-section">
              <h3>
                入向转换 <span className="en">Incoming</span>
                <span className="count">{node.incoming.length} 条</span>
              </h3>
              {node.incoming.length === 0 && <p className="ss-desc">没有其他状态直接转入本状态</p>}
              {node.incoming.map((t, i) => (
                <div className="trans-item" key={`${t.state}-${i}`}>
                  <div className="ti-route">
                    <span className="ti-arrow">来自</span>
                    <StateLink name={t.state} onNavigate={onNavigate} plain />
                    <span className="ti-arrow">当满足：</span>
                  </div>
                  <pre className="code-block">
                    <Expr code={formatCode(t.condition)} doc={doc} />
                  </pre>
                </div>
              ))}
            </section>

            <section className="ss-section">
              <h3>
                所属状态过滤器 <span className="en">State Filters</span>
                <span className="count">{filters.length} 个</span>
              </h3>
              {filters.length === 0 && <p className="ss-desc">不属于任何 StateFilter</p>}
              <div className="chip-row">
                {filters.map((f) => (
                  <span
                    className="chip"
                    key={f.name}
                    title={`包含类别: ${f.includedCategories.join(', ') || '-'}${f.excludedStates.length ? ` / 排除状态: ${f.excludedStates.join(', ')}` : ''}`}
                  >
                    {composeZh(f.name) || f.name}
                    {composeZh(f.name) && <span className="chip-en">{f.name}</span>}
                  </span>
                ))}
              </div>
            </section>

            {(node.sourceSheet || node.sourceRow) && (
              <section className="ss-section">
                <h3>
                  来源 <span className="en">Source</span>
                </h3>
                <div className="kv-row">
                  <span className="k">源表 / 源行</span>
                  <span className="v">
                    {node.sourceSheet ?? '-'} / 第 {node.sourceRow ?? '-'} 行
                  </span>
                </div>
              </section>
            )}
          </div>
        </>
      )}
      </aside>
    </>
  )
}
