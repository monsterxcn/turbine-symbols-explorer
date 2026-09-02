import { useRef, useState, type ReactNode } from 'react'
import { NAV_ITEMS, type NavPath } from '../lib/navigation'
import { useData } from '../lib/DataContextStore'
import { SourceDialog } from './SourceDialog'
import {
  IconAlert,
  IconChevronDown,
  IconDatabase,
  IconHub,
  IconInfo,
  IconSearch,
  IconTune,
  IconTurbine,
  IconWaveform,
} from './icons'

const NAV_ICONS: Record<NavPath, typeof IconHub> = {
  diagnostics: IconWaveform,
  states: IconHub,
  alarms: IconAlert,
  params: IconTune,
  search: IconSearch,
  about: IconInfo,
}

interface Props {
  active: NavPath
  onNavigate: (path: NavPath) => void
  onEasterEgg: () => void
  children: ReactNode
}

/** 应用外壳：顶栏（品牌 + 桌面导航 + 数据源）、移动端底部导航 */
export function AppShell({ active, onNavigate, onEasterEgg, children }: Props) {
  const { sources, activeId, loading } = useData()
  const [sourceOpen, setSourceOpen] = useState(false)
  const aboutClicks = useRef({ count: 0, startedAt: 0 })
  const activeSource = sources.find((s) => s.id === activeId)

  const navigate = (path: NavPath) => {
    if (path !== 'about') {
      aboutClicks.current = { count: 0, startedAt: 0 }
      onNavigate(path)
      return
    }
    const now = performance.now()
    const current = aboutClicks.current
    const withinWindow = current.count > 0 && now - current.startedAt <= 2500
    const next = withinWindow ? { ...current, count: current.count + 1 } : { count: 1, startedAt: now }
    aboutClicks.current = next
    if (next.count >= 5) {
      aboutClicks.current = { count: 0, startedAt: 0 }
      onEasterEgg()
      return
    }
    onNavigate(path)
  }

  return (
    <div className="app">
      <header className="appbar">
        <div className="brand">
          <IconTurbine size={30} />
          <div className="brand-text">
            <span className="brand-zh">风机程序表解析</span>
            <span className="brand-en">Turbine Symbols Explorer</span>
          </div>
        </div>

        <nav className="top-nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.path}
              className={`nav-item ${active === item.path ? 'active' : ''}`}
              onClick={() => navigate(item.path)}
            >
              <span className="nav-zh">{item.zh}</span>
              <span className="nav-en">{item.en}</span>
            </button>
          ))}
        </nav>

        <button
          className="source-chip"
          onClick={() => setSourceOpen(true)}
          title={activeSource?.fileName}
        >
          <IconDatabase size={17} />
          <span className="sc-label">
            <span className="sc-title">{loading ? '加载中…' : (activeSource?.label ?? '选择数据源')}</span>
            <span className="sc-sub">数据源 Source</span>
          </span>
          <IconChevronDown size={15} />
        </button>
      </header>

      <main className="app-main">{children}</main>

      <nav className="bottom-nav" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const Ic = NAV_ICONS[item.path]
          return (
            <button
              key={item.path}
              className={`nav-item ${active === item.path ? 'active' : ''}`}
              onClick={() => navigate(item.path)}
            >
              <span className="pill">
                <Ic size={19} />
              </span>
              {item.zh}
            </button>
          )
        })}
      </nav>

      {sourceOpen && <SourceDialog onClose={() => setSourceOpen(false)} />}
    </div>
  )
}
