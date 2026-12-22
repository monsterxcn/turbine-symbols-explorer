import { NAV_ITEMS, type NavPath } from './zh'

export interface Route {
  page: NavPath | 'story'
  segs: string[]
}

const VALID_PATHS = new Set<string>(NAV_ITEMS.map((n) => n.path))
VALID_PATHS.add('story')

/** 解析 #/page/seg1/seg2 形式的哈希路由 */
export function parseHash(): Route {
  const parts = window.location.hash
    .replace(/^#\/?/, '')
    .split('/')
    .map((s) => decodeURIComponent(s))
    .filter(Boolean)
  const page = (VALID_PATHS.has(parts[0]) ? parts[0] : 'states') as Route['page']
  return { page, segs: parts.slice(1) }
}

/** 站内哈希链接（用于 <a href> 与跳转） */
export const hrefFor = (page: Route['page'], ...segs: (string | undefined)[]) =>
  `#/${[page, ...segs.filter((s): s is string => Boolean(s))].map(encodeURIComponent).join('/')}`

/** 跳转（压入历史，用于跨页/进入二级菜单） */
export function goto(page: Route['page'], ...segs: (string | undefined)[]) {
  window.location.hash = hrefFor(page, ...segs)
}

/** 原地更新（不压历史，用于页内锁定/选中变化） */
export function replaceRoute(page: Route['page'], ...segs: (string | undefined)[]) {
  const url = new URL(window.location.href)
  url.hash = hrefFor(page, ...segs)
  history.replaceState(null, '', url)
  // replaceState 不触发 hashchange，手动派发保持 Router 同步
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}
