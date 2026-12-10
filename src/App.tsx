import { useCallback, useEffect, useRef, useState } from 'react'
import { DataProvider } from './lib/DataContext'
import { useData } from './lib/DataContextStore'
import type { NavPath } from './lib/zh'
import { parseHash, goto, type Route } from './lib/router'
import { AppShell } from './components/AppShell'
import { ErrorPanel } from './components/SourceDialog'
import { StateLogicPage } from './pages/StateLogicPage'
import { AlarmLogicPage } from './pages/AlarmLogicPage'
import { ParamsPage } from './pages/ParamsPage'
import { SearchPage } from './pages/SearchPage'
import { ToolsPage } from './pages/ToolsPage'
import { AboutPage } from './pages/AboutPage'
import { CreationStoryPage } from './pages/CreationStoryPage'

function Router() {
  const [route, setRoute] = useState<Route>(parseHash)
  const { doc, loading, loadError } = useData()

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // 每页记住最近的完整路由（含二级菜单/详情/搜索词）；切页返回时恢复位置。
  // 仅存于内存，刷新或重新进入网站自然清空。
  const lastSegsRef = useRef<Partial<Record<Route['page'], string[]>>>({})
  useEffect(() => {
    lastSegsRef.current[route.page] = route.segs
  }, [route])

  // 全局搜索快捷键：任意页面 Ctrl/Cmd+K；非输入状态下按 /
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable)
      const hotkey =
        ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) ||
        (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)
      if (!hotkey) return
      e.preventDefault()
      goto('search', ...(lastSegsRef.current.search ?? []))
      // 已在搜索页时 hash 不变，主动请求聚焦输入框
      window.setTimeout(() => window.dispatchEvent(new Event('pts-search-focus')), 40)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const navigate = useCallback((p: NavPath) => {
    // 点击当前页的导航 → 回到该页根；切换到其他页 → 恢复上次位置
    if (parseHash().page === p) goto(p)
    else goto(p, ...(lastSegsRef.current[p] ?? []))
  }, [])

  let content
  if (route.page === 'tools') {
    // 检修工具在本机处理用户自己的文件，不依赖 symbols 数据源是否加载完成
    content = <ToolsPage params={route.segs} />
  } else if (loading) {
    content = (
      <div className="center-note">
        <div className="spinner" aria-hidden />
        <div style={{ textAlign: 'center' }}>
          正在加载并解析 symbols 文件…
          <br />
          <small>Parsing symbols file…</small>
        </div>
      </div>
    )
  } else if (loadError && !doc) {
    content = (
      <div className="center-note">
        <div style={{ maxWidth: 520, width: '100%' }}>
          <ErrorPanel error={loadError} />
        </div>
      </div>
    )
  } else if (!doc) {
    content = (
      <div className="center-note">
        <div>暂无数据，请从右上角选择或上传 symbols.xml</div>
      </div>
    )
  } else {
    switch (route.page) {
      case 'states':
        content = <StateLogicPage doc={doc} params={route.segs} />
        break
      case 'alarms':
        content = <AlarmLogicPage doc={doc} params={route.segs} />
        break
      case 'params':
        content = <ParamsPage doc={doc} params={route.segs} />
        break
      case 'search':
        content = <SearchPage doc={doc} params={route.segs} />
        break
      case 'about':
        content = <AboutPage doc={doc} />
        break
      case 'story':
        content = <CreationStoryPage />
        break
    }
  }

  return (
    <AppShell active={route.page === 'story' ? 'about' : route.page} onNavigate={navigate} onEasterEgg={() => goto('story')}>
      {content}
    </AppShell>
  )
}

export default function App() {
  return (
    <DataProvider>
      <Router />
    </DataProvider>
  )
}
