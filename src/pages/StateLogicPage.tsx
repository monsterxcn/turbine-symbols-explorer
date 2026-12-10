import { useEffect, useMemo, useRef, useState } from 'react'
import type { SymbolsDoc } from '../types'
import { machineZh } from '../lib/zh'
import { goto, replaceRoute } from '../lib/router'
import { GROUP_COLOR, categoryGroup, type ColorGroup } from '../graph/model'
import { StateGraph } from '../graph/StateGraph'
import { StateSidebar } from '../components/StateSidebar'
import { DockingMenu } from '../components/DockingMenu'
import { StateTable } from '../components/StateTable'

type StateView = 'graph' | 'table'
/** 视图选择在本次会话内跨状态机、跨页面保持 */
let lastView: StateView = 'graph'

const GROUP_LABEL: Record<ColorGroup, string> = {
  danger: '紧急/安全链',
  error: '错误/故障',
  warn: '停机/挂起',
  manual: '手动/就地',
  success: '发电/运行',
  startup: '启动/同步',
  powerup: '上电/初始化',
  calm: '待机/等待',
  neutral: '其他',
}

interface Props {
  doc: SymbolsDoc
  /** 路由参数：[machine?, state?] */
  params: string[]
}

/**
 * 状态逻辑页。路由即状态：#/states/<machine>/<state>
 * 进入时展示各状态机的二级菜单卡片；点击后卡片以 FLIP 动画吸附到导航栏下方。
 */
export function StateLogicPage({ doc, params }: Props) {
  const machine = params[0] && doc.states.has(params[0]) ? params[0] : null
  const lockedParam = params[1] ?? null
  const locked =
    machine && lockedParam && doc.stateIndex.get(machine)?.has(lockedParam) ? lockedParam : null

  const areaRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<StateView>(lastView)
  const switchView = (next: StateView) => {
    lastView = next
    setView(next)
  }
  const [isDesktop, setIsDesktop] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia('(min-width: 900px)').matches,
  )

  useEffect(() => {
    const mq = matchMedia('(min-width: 900px)')
    const onChange = () => setIsDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // ESC 取消锁定
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && machine) replaceRoute('states', machine)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [machine])

  const menuItems = useMemo(
    () =>
      doc.machines.map((m) => ({
        key: m.name,
        zh: machineZh(m.name),
        en: m.name,
        meta: `${m.stateCount} 个状态 · ${m.transitionCount} 条转换`,
      })),
    [doc],
  )

  const legendGroups = useMemo(() => {
    if (!machine) return []
    const groups = new Map<ColorGroup, number>()
    for (const s of doc.states.get(machine) ?? []) {
      const g = categoryGroup(s.category)
      groups.set(g, (groups.get(g) ?? 0) + 1)
    }
    return [...groups.entries()].sort((a, b) => b[1] - a[1])
  }, [doc, machine])

  const sidebarOpen = Boolean(locked)
  const selectState = (s: string | null) => replaceRoute('states', machine!, s ?? undefined)
  const insetRight = sidebarOpen && isDesktop ? Math.min(400, window.innerWidth * 0.92) : 0
  const insetBottom =
    sidebarOpen && !isDesktop
      ? Math.min((areaRef.current?.clientHeight ?? window.innerHeight) * 0.56, 480)
      : 0

  return (
    <div className="page page-states">
      {!machine && (
        <>
          <div className="page-head">
            <h1 className="ph-zh">状态逻辑</h1>
            <span className="ph-en">State Machine Logic</span>
            <span className="ph-extra">{doc.meta.version}</span>
          </div>
          <div className="select-hint">
            风电机组各部位拥有独立的状态机，请选择要查看的状态机
            <span className="sh-en">
              Each subsystem has its own state machine — pick one to explore
            </span>
          </div>
        </>
      )}

      <DockingMenu
        items={menuItems}
        selected={machine}
        onSelect={(m) => goto('states', m)}
      />

      {machine && (
        <div className={`graph-area view-${view}`} ref={areaRef}>
          <div className="view-switch" role="group" aria-label="状态机视图">
            <button aria-pressed={view === 'graph'} onClick={() => switchView('graph')}>图</button>
            <button aria-pressed={view === 'table'} onClick={() => switchView('table')}>表</button>
          </div>
          {view === 'graph' ? (
            <>
              <StateGraph
                doc={doc}
                machine={machine}
                lockedState={locked}
                onLockChange={selectState}
                insetRight={insetRight}
                insetBottom={insetBottom}
              />
              {!locked && (
                <div className="graph-hint">
                  移动鼠标聚拢相关状态 · 点击锁定查看详情
                </div>
              )}
              <div className="graph-legend">
                {legendGroups.map(([g, n]) => (
                  <span className="lg-item" key={g}>
                    <span className="lg-dot" style={{ background: GROUP_COLOR[g] }} />
                    {GROUP_LABEL[g]} {n}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <StateTable doc={doc} machine={machine} lockedState={locked} onSelect={selectState} />
          )}
          <StateSidebar
            doc={doc}
            machine={machine}
            stateName={locked}
            onClose={() => replaceRoute('states', machine)}
            onNavigate={(s) => replaceRoute('states', machine, s)}
          />
        </div>
      )}
    </div>
  )
}
