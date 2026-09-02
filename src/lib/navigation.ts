/** 供应用外壳和哈希路由使用的轻量导航元数据。 */
export const NAV_ITEMS = [
  { path: 'diagnostics', zh: '故障诊断', en: 'Diagnostics' },
  { path: 'states', zh: '状态逻辑', en: 'State Logic' },
  { path: 'alarms', zh: '报警逻辑', en: 'Alarm Logic' },
  { path: 'params', zh: '参数变量', en: 'Parameters' },
  { path: 'search', zh: '搜索', en: 'Search' },
  { path: 'about', zh: '关于', en: 'About' },
] as const

export type NavPath = (typeof NAV_ITEMS)[number]['path']
