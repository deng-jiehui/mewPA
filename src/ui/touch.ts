import { useRef, type TouchEvent, type MouseEvent, type PointerEvent } from 'react'
import { tapHaptic } from '../ledger/android-bridge'

const timers = new WeakMap<HTMLElement, number>()

function button(target: EventTarget) {
  if (!(target instanceof Element)) return
  const element = target.closest<HTMLElement>('button,summary,a[href]')
  if (element && !element.matches(':disabled,[aria-disabled="true"]')) return element
}
function release(el: HTMLElement) {
  clearTimeout(timers.get(el))
  delete el.dataset.press
  timers.delete(el)
}

function pulse(el: HTMLElement) {
  // 轻点也保留一个足以看见的按压态，不读布局、不计算触点坐标。
  clearTimeout(timers.get(el))
  el.dataset.press = 'true'
  timers.set(
    el,
    window.setTimeout(() => release(el), 105),
  )
}
export function tapDown(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const el = button(event.target)
  if (el) pulse(el)
}
export function tapCancel(event: PointerEvent) {
  const el = button(event.target)
  if (el) release(el)
}
export function tapClick(event: MouseEvent) {
  const el = button(event.target)
  if (!el) return
  if (event.detail === 0) pulse(el)
  // 只有真实点击触发系统反馈。拖动滚动、脚本调用均不会震动。
  if (event.isTrusted) tapHaptic()
}

interface Press {
  target: HTMLButtonElement
  id: number
  x: number
  y: number
  moved: boolean
}

// 键盘收起时按钮会移位，部分 WebView 只派发 touchend 而没有 click。
// 短促触摸在松手时提交，取消浏览器的合成点击。鼠标、键盘和读屏仍走标准 click。
export function useComposerTap() {
  const press = useRef<Press | undefined>(undefined)
  function target(e: { target: EventTarget }) {
    if (!(e.target instanceof Element) || e.target.closest('dialog')) return
    const button = e.target.closest('button')
    if (button && !button.disabled) return button
  }
  function keepFocus(e: MouseEvent | PointerEvent) {
    if (target(e)) e.preventDefault()
  }
  function track(e: TouchEvent) {
    const p = press.current
    if (!p) return
    const point = Array.from(e.changedTouches).find((t) => t.identifier === p.id)
    if (!point || Math.hypot(p.x - point.clientX, p.y - point.clientY) > 14) p.moved = true
  }
  return {
    onMouseDownCapture: keepFocus,
    onPointerDownCapture: keepFocus,
    onTouchStartCapture: (e: TouchEvent) => {
      const button = target(e)
      const point = e.touches[0]
      press.current =
        button && point && e.touches.length === 1
          ? {
              target: button,
              id: point.identifier,
              x: point.clientX,
              y: point.clientY,
              moved: false,
            }
          : undefined
    },
    onTouchMoveCapture: track,
    onTouchCancelCapture: () => {
      press.current = undefined
    },
    onTouchEndCapture: (e: TouchEvent) => {
      const p = press.current
      track(e)
      press.current = undefined
      if (!p || !e.cancelable) return
      e.preventDefault()
      if (p.moved || p.target.disabled || !p.target.isConnected || e.touches.length) return
      if (e.isTrusted) tapHaptic()
      p.target.click()
    },
  }
}
