import { useCallback, useEffect, useState } from 'react'
import { DataProvider } from './lib/DataContext'
import { useData } from './lib/DataContextStore'
import type { NavPath } from './lib/zh'
import { parseHash, goto, type Route } from './lib/router'
import { AppShell } from './components/AppShell'
import { ErrorPanel } from './components/SourceDialog'
import { StateLogicPage } from './pages/StateLogicPage'
import { AlarmLogicPage } from './pages/AlarmLogicPage'
import { ParamsPage } from './pages/ParamsPage'
import { PlaceholderPage } from './pages/PlaceholderPage'
import { CreationStoryPage } from './pages/CreationStoryPage'

function Router() {
  const [route, setRoute] = useState<Route>(parseHash)
  const { doc, loading, loadError } = useData()

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const navigate = useCallback((p: NavPath) => goto(p), [])

  let content
  if (loading) {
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
        content = (
          <PlaceholderPage
            zh="搜索"
            en="Search"
            doc={doc}
            note="此页将支持按名称、描述、表达式全文检索状态、报警、参数与变量。"
          />
        )
        break
      case 'about':
        content = (
          <PlaceholderPage
            zh="关于"
            en="About"
            doc={doc}
            note="此页将介绍本工具的用途、symbols 文件的背景知识与使用说明。"
          />
        )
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
