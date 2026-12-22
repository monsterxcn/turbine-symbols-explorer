import { useSyncExternalStore } from 'react'

/** 全站系统配置（持久化于 localStorage，跨会话生效） */
export type ThemeMode = 'system' | 'light' | 'dark'
export type AlarmDetailLayout = 'sidebar' | 'page'
export type TraceLayout = 'collapse' | 'tree'

export interface AppSettings {
  /** 页面色彩模式 */
  theme: ThemeMode
  /** 报警逻辑详情布局：侧边栏 / 独立页 */
  alarmDetail: AlarmDetailLayout
  /** 报警信号溯源布局：折叠式列表 / 从左到右的树状图 */
  traceLayout: TraceLayout
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  alarmDetail: 'sidebar',
  traceLayout: 'tree',
}

const ALLOWED: { [K in keyof AppSettings]: readonly AppSettings[K][] } = {
  theme: ['system', 'light', 'dark'],
  alarmDetail: ['sidebar', 'page'],
  traceLayout: ['collapse', 'tree'],
}

/** 逐项校验：只取当前仍存在的设置项与取值，其余回退默认值 */
function pick<K extends keyof AppSettings>(saved: Partial<AppSettings>, key: K): AppSettings[K] {
  const value = saved[key]
  return value !== undefined && ALLOWED[key].includes(value) ? value : DEFAULT_SETTINGS[key]
}

const STORAGE_KEY = 'pts.settings'

function load(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const saved = JSON.parse(raw) as Partial<AppSettings>
      return { theme: pick(saved, 'theme'), alarmDetail: pick(saved, 'alarmDetail'), traceLayout: pick(saved, 'traceLayout') }
    }
  } catch {
    /* 配置损坏时回退默认值 */
  }
  return { ...DEFAULT_SETTINGS }
}

let current = load()
const listeners = new Set<() => void>()

/** 将主题应用到根元素：system 时移除标记，交回 prefers-color-scheme 决定 */
function applyTheme(theme: ThemeMode) {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
}

export function getSettings(): AppSettings {
  return current
}

export function updateSettings(patch: Partial<AppSettings>) {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    /* 隐私模式等场景下仅本次会话生效 */
  }
  applyTheme(current.theme)
  for (const listener of listeners) listener()
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** React hook：读取设置并跟随变化重渲染 */
export function useSettings(): AppSettings {
  return useSyncExternalStore(subscribeSettings, getSettings)
}

// 模块加载即应用持久化主题，避免首屏闪烁
applyTheme(current.theme)
