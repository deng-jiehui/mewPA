import type { NativeReceipt } from './ledger'

export type PaymentHint = { id: string; source: 'wechat' | 'alipay'; occurredAt: string }
export type NativeStatus = {
  authorized: boolean
  enabled: boolean
  pending: number
  connected?: boolean
  listener?: 'idle' | 'waiting' | 'connected' | 'failed' | 'timeout'
  oppo?: boolean
  backgroundRestricted?: boolean
  hints?: PaymentHint[]
  hintCount?: number
  wechatMasked?: boolean
  alipayMasked?: boolean
  lastReason?: 'hint' | 'record' | 'review' | ''
  lastSource?: 'wechat' | 'alipay' | ''
  lastTime?: string
}
type Waiter = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

// 只有内置页面可以接收原生单用消息端口，普通浏览器无通知能力。
const origin = 'https://appassets.androidplatform.net'
const available =
  typeof window !== 'undefined' &&
  window.location.origin === origin &&
  window.location.pathname === '/index.html' &&
  /\bMewPAAndroid\/1\b/.test(navigator.userAgent)
let port: MessagePort | undefined
let serial = 0
let connect: () => void
const ready = new Promise<void>((resolve) => {
  connect = resolve
})
const waiting = new Map<string, Waiter>()
if (available) {
  window.addEventListener('message', (event) => {
    if (port || event.data !== 'mewpa-bridge' || event.ports.length !== 1) return
    if (event.origin && event.origin !== 'null' && event.origin !== origin) return
    port = event.ports[0]
    port.onmessage = (message) => {
      let value: { id: string; event?: string; ok: boolean; result?: unknown; error?: string }
      try {
        value = JSON.parse(message.data)
      } catch {
        return
      }
      if (!value || typeof value !== 'object') return
      if (value.event === 'ledger-notifications') {
        window.dispatchEvent(new Event('ledger-notifications'))
        return
      }
      if (value.event === 'reading-finished') {
        window.dispatchEvent(new Event('mew-reading-finished'))
        return
      }
      const task = waiting.get(value.id)
      if (!task) return
      waiting.delete(value.id)
      clearTimeout(task.timer)
      if (value.ok === true) task.resolve(value.result)
      else task.reject(new Error(value.error || '设备操作未成功'))
    }
    port.start()
    connect()
  })
}

async function call<T>(method: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!available) throw new Error('请在 mewPA Android 应用中使用此功能')
  if (!port) {
    let deadline: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        ready,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new Error('设备连接超时，请重新打开 mewPA')), 6000)
        }),
      ])
    } finally {
      clearTimeout(deadline)
    }
  }
  const id = String(++serial)
  const data = JSON.stringify({ id, method, args })
  if (data.length > 32 * 1024 * 1024) throw new Error('文件过大，请缩小导出范围')
  const active = port
  if (!active) throw new Error('设备连接未就绪')
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        waiting.delete(id)
        reject(new Error('设备操作超时，请重试'))
      },
      method === 'exportFile' ||
        method === 'setEnabled' ||
        method === 'dictate' ||
        method === 'checkWebUpdate'
        ? 180000
        : 8000,
    )
    waiting.set(id, { resolve: (v) => resolve(v as T), reject, timer })
    try {
      active.postMessage(data)
    } catch (error) {
      clearTimeout(timer)
      waiting.delete(id)
      reject(error)
    }
  })
}

export function tapHaptic() {
  if (!available || !port) return
  try {
    port.postMessage(JSON.stringify({ id: '0', method: 'tap', args: {} }))
  } catch {
    /* 页面切换期间可忽略的轻触反馈。 */
  }
}

export const nativeLedger = Object.freeze({
  available,
  status: () => call<NativeStatus>('status'),
  setEnabled: (enabled: boolean) => call<NativeStatus>('setEnabled', { enabled }),
  openSettings: () => call<boolean>('openSettings'),
  dismissHint: (id: string) => call<boolean>('dismissHint', { id }),
  reconnect: () => call<boolean>('reconnectListener'),
  repair: () => call<boolean>('repairListener'),
  appSettings: () => call<boolean>('listenerAppSettings'),
  openWeChat: () => call<boolean>('wechatNotifications'),
  list: () => call<NativeReceipt[]>('list'),
  ack: (ids: string[]) => call<boolean>('ack', { ids }),
  clear: () => call<boolean>('clear'),
  exportFile: (filename: string, content: string, mime: string) =>
    call<boolean>('exportFile', { filename, content, mime }),
})

export const nativeDevice = Object.freeze({
  available,
  openDraft: (fields: Record<string, unknown>) => call<boolean>('openDraft', fields),
  dictate: () => call<string>('dictate'),
  read: (text: string) => call<boolean>('readText', { text }),
})

type UpdateResponse = {
  state: 'current' | 'ready' | 'checking' | 'failed' | 'native' | 'rolledBack' | 'unavailable'
  version: string
}
export const nativeUpdates = Object.freeze({
  mounted: (build: string) => call<UpdateResponse>('webMounted', { build }),
  check: () => call<UpdateResponse>('checkWebUpdate'),
  apply: () => call<boolean>('applyWebUpdate'),
})
