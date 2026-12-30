import { useCallback, useEffect, useRef, useState } from 'react'
import { NetworkError } from '../core/http'
import { relayCall, type RelaySession } from '../core/relay'
import type { Toast } from './kit'
import type { SavedDevice } from '../core/remember'

type Phase = 'loading' | 'idle' | 'joining' | 'online' | 'offline' | 'expired' | 'revoked' | 'removing'
export interface ConnectionState {
  phase: Phase
  remembered: boolean
  relay?: RelaySession
}
const idle: ConnectionState = { phase: 'idle', remembered: false }
export function useConnection(paused: boolean, toast: Toast) {
  const [state, setState] = useState<ConnectionState>({ ...idle, phase: 'loading' })
  const current = useRef(state)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const job = useRef<AbortController | undefined>(undefined)
  const attempts = useRef(0)
  const timeout = useRef(0)
  const known = useRef<SavedDevice | undefined>(undefined)
  const channel = useRef<BroadcastChannel | undefined>(undefined)
  const manual = useRef(false)

  const update = useCallback((next: ConnectionState) => {
    current.current = next
    setState(next)
  }, [])
  const cancel = useCallback(() => {
    job.current?.abort()
    job.current = undefined
    clearTimeout(timeout.current)
  }, [])
  const check = useCallback(
    async (newAddress?: string) => {
      if (current.current.phase === 'removing') return
      cancel()
      const controller = new AbortController()
      job.current = controller
      const signal = controller.signal
      const previous = current.current
      let saved: SavedDevice | undefined
      try {
        await saving.current
        if (signal.aborted) return
        const { readDevice, removeDevice, reconnectDevice, parseNewAddress } =
          await import('../core/remember')
        saved = await readDevice()
        if (signal.aborted) return
        if (!saved) {
          known.current = undefined
          if (previous.relay && !previous.remembered) {
            await relayCall({ relay: previous.relay, signal }, 'status', {})
            if (!signal.aborted) update({ ...previous, phase: 'online' })
          } else if (previous.phase !== 'expired' && previous.phase !== 'revoked') update(idle)
          return
        }
        known.current = saved
        if (!previous.relay || newAddress) update({ phase: 'joining', remembered: true })
        let replacement: string | undefined
        if (newAddress) {
          try {
            replacement = parseNewAddress(newAddress)
          } catch {
            update(previous)
            toast('请填写电脑配对卡上显示的临时主机名，不用粘贴密钥。')
            return
          }
        }
        try {
          const connection = await reconnectDevice(saved, location.origin, fetch, signal, replacement)
          if (signal.aborted) return
          attempts.current = 0
          update({ phase: 'online', remembered: true, relay: connection })
          if (replacement) channel.current?.postMessage('changed')
        } catch (e) {
          if (signal.aborted) return
          if (!replacement && e instanceof NetworkError && [401, 410].includes(e.status)) {
            await removeDevice(saved.id)
            if (signal.aborted) return
            known.current = undefined
            update({ ...idle, phase: e.status === 410 ? 'expired' : 'revoked' })
            return
          }
          throw e
        }
      } catch (e) {
        if (signal.aborted) return
        if (!saved && !known.current && !previous.remembered) {
          if (previous.relay && !previous.remembered) {
            if (e instanceof NetworkError && [401, 410].includes(e.status))
              update({ ...idle, phase: e.status === 410 ? 'expired' : 'revoked' })
            else update({ ...previous, phase: 'offline' })
          } else update(idle)
          return
        }
        if (newAddress) toast('未能验证新地址，原配对已保留。')
        update({ phase: 'offline', remembered: true })
        if (navigator.onLine && !document.hidden) {
          const delays = [3000, 9000, 15000, 30000]
          timeout.current = window.setTimeout(
            () => void check(),
            delays[Math.min(attempts.current++, delays.length - 1)],
          )
        }
      } finally {
        if (job.current === controller) job.current = undefined
      }
    },
    [cancel, toast, update],
  )
  const accept = useCallback(
    async (relay: RelaySession, invite: string, remember: boolean) => {
      cancel()
      const controller = new AbortController()
      job.current = controller
      let persisted = false
      const work = saving.current.then(async () => {
        const { rememberDevice, removeDevice } = await import('../core/remember')
        if (remember) {
          known.current = await rememberDevice(relay, invite, location.origin)
          persisted = true
        } else {
          await removeDevice()
          known.current = undefined
        }
      })
      saving.current = work.catch(() => {})
      await saving.current
      if (controller.signal.aborted) return false
      job.current = undefined
      attempts.current = 0
      manual.current = true
      update({ phase: 'online', relay, remembered: persisted })
      channel.current?.postMessage('changed')
      toast(
        remember && !persisted
          ? '浏览器未能保存配对，本次会话仍可使用。'
          : persisted
            ? '已记住这台电脑，下次打开会自动连接'
            : '已连接，仅限本次使用',
      )
      return true
    },
    [cancel, toast, update],
  )
  const forget = useCallback(
    async (erase = false) => {
      if (current.current.phase === 'removing') return
      cancel()
      const previous = current.current
      const record = known.current
      known.current = undefined
      update({ ...previous, phase: 'removing' })
      const revoke = previous.relay
        ? relayCall({ relay: previous.relay }, 'disconnect', {})
            .then(() => true)
            .catch(() => false)
        : Promise.resolve(!previous.remembered)
      const work = saving.current.then(async () => {
        const { removeDevice } = await import('../core/remember')
        await removeDevice(erase ? undefined : record?.id)
      })
      let erased = true
      saving.current = work.catch(() => {
        erased = false
      })
      await saving.current
      channel.current?.postMessage('changed')
      const revoked = await revoke
      update(idle)
      if (!erased) toast('无法清除本机配对，请检查设备存储并停止电脑服务。')
      else if (!revoked) toast('手机已忘记配对。电脑当前不可达，如需撤销所有访问请停止电脑服务。')
      else if (!erase) toast('已忘记这台电脑')
    },
    [cancel, toast, update],
  )
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const bus = new BroadcastChannel('mewpa-trusted-device')
    channel.current = bus
    bus.onmessage = () => {
      if (!paused) void check()
    }
    return () => {
      bus.close()
      channel.current = undefined
    }
  }, [check, paused])
  useEffect(() => {
    if (paused) {
      cancel()
      return
    }
    const active = () => {
      if (!document.hidden && !job.current) void check()
    }
    const offline = () => {
      if (current.current.phase === 'removing') return
      cancel()
      if (current.current.remembered) update({ phase: 'offline', remembered: true })
      else if (current.current.relay) update({ ...current.current, phase: 'offline' })
      else if (current.current.phase === 'loading') void check()
    }
    if (manual.current) manual.current = false
    else void check()
    document.addEventListener('visibilitychange', active)
    window.addEventListener('pageshow', active)
    window.addEventListener('online', active)
    window.addEventListener('offline', offline)
    window.addEventListener('mew-resume', active)
    return () => {
      cancel()
      document.removeEventListener('visibilitychange', active)
      window.removeEventListener('pageshow', active)
      window.removeEventListener('online', active)
      window.removeEventListener('offline', offline)
      window.removeEventListener('mew-resume', active)
    }
  }, [paused, check, cancel, update])
  useEffect(() => {
    const deadline = state.relay?.expiresAt
    if (deadline == null) return
    let clock: number
    const expire = () => {
      if (current.current.relay !== state.relay) return
      const remaining = deadline - Date.now()
      if (remaining > 0) {
        clock = window.setTimeout(expire, Math.min(remaining, 2147483000))
        return
      }
      const old = known.current
      if (old) void import('../core/remember').then((m) => m.removeDevice(old.id)).catch(() => {})
      known.current = undefined
      update({ ...idle, phase: 'expired' })
    }
    expire()
    return () => clearTimeout(clock)
  }, [state.relay, update])
  return { ...state, check, forget, accept }
}
export type PairedDevice = ReturnType<typeof useConnection>
