import { useCallback, useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react'

/**
 * 移动端底部抽屉手势：
 * - 在抽屉上向上滑：升至显示区域顶端（tall）；
 * - 内容滚动到顶后向下滑：tall 时先回半高，半高时收起抽屉。
 * 桌面端无触摸事件，行为不变。
 */
export function useDrawerSwipe(open: boolean, onClose: () => void) {
  const [tall, setTall] = useState(false)
  const startYRef = useRef(0)
  const firedRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // 抽屉关闭后回到半高，供下次打开使用
  useEffect(() => {
    if (!open) setTall(false)
  }, [open])

  const onTouchStart = useCallback((e: ReactTouchEvent) => {
    startYRef.current = e.touches[0].clientY
    firedRef.current = false
  }, [])

  const onTouchMove = useCallback(
    (e: ReactTouchEvent) => {
      if (firedRef.current) return
      const dy = e.touches[0].clientY - startYRef.current
      const atTop = (bodyRef.current?.scrollTop ?? 0) <= 0
      if (dy < -36 && !tall) {
        firedRef.current = true
        setTall(true)
      } else if (dy > 36 && atTop) {
        firedRef.current = true
        if (tall) setTall(false)
        else onClose()
      }
    },
    [tall, onClose],
  )

  return { tall, bodyRef, handlers: { onTouchStart, onTouchMove } }
}
