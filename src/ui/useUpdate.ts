import { useCallback, useEffect, useRef, useState } from 'react'
import { nativeLedger, nativeUpdates } from '../ledger/android-bridge'

type Phase =
  | 'idle'
  | 'checking'
  | 'ready'
  | 'current'
  | 'failed'
  | 'native'
  | 'rolledBack'
  | 'unavailable'
  | 'applying'
const interval = 15 * 60 * 1000
const labels: Record<Phase, string> = {
  idle: '检查更新',
  checking: '检查中',
  ready: '立即更新',
  current: '已是最新',
  failed: '重试更新',
  native: '需升级安装包',
  rolledBack: '已回退',
  unavailable: '暂不可用',
  applying: '更新中',
}
const metadata = () => document.querySelector<HTMLMetaElement>('meta[name="mewpa-build"]')

// 已打开的页面只显示提示。版本切换必须等到下次启动或用户主动点击。
export function useUpdate() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [offered, setOffered] = useState('')
  const [version, setVersion] = useState('')
  useEffect(() => {
    if (phase !== 'current') return
    const timer = window.setTimeout(() => setPhase((p) => (p === 'current' ? 'idle' : p)), 2500)
    return () => window.clearTimeout(timer)
  }, [phase])
  const run = useRef<() => void>(() => {})
  useEffect(() => {
    const build = metadata()?.content
    if (!build) return
    setVersion(metadata()?.dataset.release || '')
    let disposed = false,
      inFlight = false,
      pending = false,
      last = 0
    const android = nativeLedger.available
    const sw = android ? undefined : navigator.serviceWorker
    let registration: ServiceWorkerRegistration | undefined
    let expiry: number | undefined
    const report = (state: Phase, version = '') => {
      if (disposed || pending) return
      if (state === 'ready') {
        pending = true
        setOffered(version)
      }
      setPhase(state)
    }
    const requestVersion = () => sw?.controller?.postMessage({ type: 'mew-version' })
    const onVersion = (event: MessageEvent) => {
      if (!sw?.controller || event.source !== sw.controller || event.data?.type !== 'mew-version') return
      const { build: next, version } = event.data
      if (typeof next !== 'string' || !/^[a-f0-9]{18}$/.test(next) || typeof version !== 'string') return
      if (next !== build) report('ready', version)
      else if (!registration?.installing) report('current')
    }
    const check = async (manual = false) => {
      if (disposed || pending || inFlight) return
      if (!manual && (document.hidden || Date.now() - last < interval)) return
      inFlight = true
      last = Date.now()
      if (manual || android) report('checking')
      try {
        if (android) {
          const result = await nativeUpdates.check()
          if (result?.state === 'ready' || result?.state === 'native' || result?.state === 'rolledBack')
            report(result.state, result.version)
          else report(result?.state === 'current' ? (manual ? 'current' : 'idle') : 'failed')
        } else if (sw) {
          if (!registration)
            registration = await sw.register('./sw.js', { scope: './', updateViaCache: 'none' })
          else await registration.update()
          if (disposed) return
          requestVersion()
          const incoming = registration.installing ?? registration.waiting
          if (incoming) {
            const changed = () => {
              if (incoming.state === 'activated' || incoming.state === 'redundant') {
                incoming.removeEventListener('statechange', changed)
                if (incoming.state === 'activated') requestVersion()
                else if (manual) report('failed')
              }
            }
            incoming.addEventListener('statechange', changed)
            changed()
          }
          if (manual) {
            clearTimeout(expiry)
            expiry = window.setTimeout(() => {
              if (!disposed && !pending) setPhase((p) => (p === 'checking' ? 'failed' : p))
            }, 30000)
          }
        } else report('unavailable')
      } catch {
        if (manual) report('failed')
      } finally {
        inFlight = false
      }
    }
    const resume = () => {
      if (!document.hidden) void check()
    }
    const online = () => {
      last = 0
      resume()
    }
    sw?.addEventListener('message', onVersion)
    sw?.addEventListener('controllerchange', requestVersion)
    if (android) {
      void nativeUpdates
        .mounted(build)
        .then((reply) => {
          if (reply?.state === 'current') resume()
          else report('unavailable')
        })
        .catch(() => report('unavailable'))
    } else resume()
    run.current = () => void check(true)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('mew-resume', resume)
    window.addEventListener('online', online)
    const timer = window.setInterval(resume, interval)
    return () => {
      disposed = true
      clearTimeout(expiry)
      clearInterval(timer)
      run.current = () => {}
      sw?.removeEventListener('message', onVersion)
      sw?.removeEventListener('controllerchange', requestVersion)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('mew-resume', resume)
      window.removeEventListener('online', online)
    }
  }, [])
  const activate = useCallback(async () => {
    if (phase !== 'ready') {
      run.current()
      return
    }
    setPhase('applying')
    if (nativeLedger.available) {
      try {
        if (!(await nativeUpdates.apply())) setPhase('ready')
      } catch {
        setPhase('ready')
      }
    } else window.location.reload()
  }, [phase])
  return { version, offered, phase, label: labels[phase], activate }
}
export type AppUpdate = ReturnType<typeof useUpdate>
