import { useRef } from 'react'

/** 区分拖拽与单击：移动距离小于阈值则打开链接 */
export function useOpenOnClick(url: string, threshold = 6) {
  const start = useRef<{ x: number; y: number } | null>(null)

  return {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = { x: e.clientX, y: e.clientY }
    },
    onClick: (e: React.MouseEvent) => {
      // 已由内部 <a> 处理时不再重复打开
      if ((e.target as HTMLElement).closest('a')) return
      const s = start.current
      start.current = null
      if (!s) return
      const dx = Math.abs(e.clientX - s.x)
      const dy = Math.abs(e.clientY - s.y)
      if (dx > threshold || dy > threshold) return
      if (!url) return
      window.open(url, '_blank', 'noopener,noreferrer')
    },
  }
}
