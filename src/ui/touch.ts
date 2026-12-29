import type { MouseEvent, PointerEvent } from 'react'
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
