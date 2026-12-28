import type { MouseEvent, PointerEvent } from 'react'
import { tapHaptic } from '../ledger/android-bridge'

const timers = new WeakMap<HTMLElement, number>()

function button(target: EventTarget) {
  if (!(target instanceof Element)) return
  const element = target.closest<HTMLElement>('button,summary,a[href]')
  if (element && !element.matches(':disabled,[aria-disabled="true"]')) return element
}
function pulse(el: HTMLElement, x: number, y: number) {
  const box = el.getBoundingClientRect()
  el.style.setProperty('--tap-x', x - box.left + 'px')
  el.style.setProperty('--tap-y', y - box.top + 'px')
  el.dataset.press = el.dataset.press === 'a' ? 'b' : 'a'
  clearTimeout(timers.get(el))
  timers.set(
    el,
    window.setTimeout(() => {
      delete el.dataset.press
      el.style.removeProperty('--tap-x')
      el.style.removeProperty('--tap-y')
      timers.delete(el)
    }, 440),
  )
}
export function tapDown(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const el = button(event.target)
  if (el) pulse(el, event.clientX, event.clientY)
}
export function tapClick(event: MouseEvent) {
  const el = button(event.target)
  if (!el) return
  if (event.detail === 0) {
    const box = el.getBoundingClientRect()
    pulse(el, box.left + box.width / 2, box.top + box.height / 2)
  }
  // 只有真实点击触发系统反馈。拖动滚动、脚本调用均不会震动。
  if (event.isTrusted) tapHaptic()
}
