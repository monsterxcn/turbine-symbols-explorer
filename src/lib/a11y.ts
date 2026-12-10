import type { KeyboardEvent } from 'react'

/**
 * 整行可点击的表格行：鼠标点击之外，支持 Tab 聚焦与 Enter / 空格激活。
 * 只响应行本身获得焦点时的按键，行内按钮、链接等子元素的按键照常交给它们处理。
 */
export function rowActivation(onActivate: () => void) {
  return {
    tabIndex: 0,
    onClick: onActivate,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onActivate()
      }
    },
  }
}
