import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleCheck, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react'
import { nativeLedger, type NativeStatus } from './android-bridge'
import { waitForListener } from './listener'

type Mode = 'idle' | 'waiting' | 'repair' | 'timeout' | 'failed' | 'ready'
export function ListenerRecovery({
  status,
  update,
}: {
  status: NativeStatus
  update: (s: NativeStatus) => void
}) {
  const [mode, setMode] = useState<Mode>('idle')
  const [error, setError] = useState('')
  const task = useRef<AbortController | undefined>(undefined)
  const run = useCallback(
    async (operation: 'request' | 'repair' | 'watch') => {
      if (task.current) return
      const job = new AbortController()
      task.current = job
      setError('')
      setMode(operation === 'repair' ? 'repair' : 'waiting')
      try {
        if (operation === 'request') await nativeLedger.reconnect()
        if (operation === 'repair') await nativeLedger.repair()
        const state = await waitForListener(nativeLedger.status, job.signal)
        if (job.signal.aborted) return
        update(state)
        setMode(
          state.connected
            ? 'ready'
            : !state.enabled || !state.authorized
              ? 'idle'
              : state.listener === 'failed'
                ? 'failed'
                : 'timeout',
        )
      } catch (e) {
        if (job.signal.aborted) return
        setMode('failed')
        setError(e instanceof Error ? e.message : '未收到设备反馈，请检查系统授权。')
        try {
          const latest = await nativeLedger.status()
          if (!job.signal.aborted) update(latest)
        } catch {
          /* 保留原错误说明。 */
        }
      } finally {
        if (task.current === job) task.current = undefined
      }
    },
    [update],
  )
  useEffect(
    () => () => {
      task.current?.abort()
      task.current = undefined
    },
    [],
  )
  useEffect(() => {
    if (status.connected || !status.authorized || !status.enabled) {
      task.current?.abort()
      task.current = undefined
      setError('')
      setMode((previous) => (status.connected && previous !== 'idle' ? 'ready' : 'idle'))
    } else if (status.listener === 'waiting' && !task.current) void run('watch')
  }, [status.authorized, status.connected, status.enabled, status.listener, run])
  const working = mode === 'waiting' || mode === 'repair'
  const stuck =
    !working &&
    !status.connected &&
    (mode === 'timeout' ||
      mode === 'failed' ||
      status.listener === 'failed' ||
      status.listener === 'timeout')
  async function open(app = false) {
    setError('')
    try {
      if (app) await nativeLedger.appSettings()
      else await nativeLedger.openSettings()
    } catch (e) {
      setError(e instanceof Error ? e.message : '请从系统设置中打开应用信息。')
    }
  }
  if (status.connected && status.authorized && !status.backgroundRestricted && mode !== 'ready')
    return null
  return (
    <section className="ml-recovery" aria-label="监听连接检查">
      {status.authorized && status.connected && mode === 'ready' && (
        <p className="ml-linked" role="status">
          <CircleCheck size={18} />
          监听已连接，正在等待新的支付通知。
        </p>
      )}
      {working && (
        <p className="ml-linking" role="status">
          <RefreshCw size={17} />
          {mode === 'repair' ? '正在重新登记监听组件…' : '正在等待系统连接，约需 6 秒…'}
        </p>
      )}
      {!!error && (
        <p className="ml-alert" role="alert">
          {error}
        </p>
      )}
      {!status.authorized && (
        <button className="ml-primary" type="button" onClick={() => void open()}>
          去系统授权通知访问
        </button>
      )}
      {status.authorized && status.connected === false && (
        <>
          {stuck && (
            <p className="ml-slow" role="status">
              {mode === 'failed' || status.listener === 'failed'
                ? '系统暂时未接受请求。'
                : '系统未确认连接，暂时收不到支付通知。'}
              可修复 mewPA 的监听组件，不会清空账目。仍未连接时，请在系统设置里关闭再开启 mewPA
              的通知使用权，然后返回这里。
            </p>
          )}
          <button
            type="button"
            className={stuck ? 'ml-soft' : 'ml-primary'}
            disabled={working}
            onClick={() => void run('request')}
          >
            <RefreshCw size={17} />
            {working ? '正在连接…' : '重新连接监听服务'}
          </button>
          {stuck && (
            <button type="button" className="ml-primary" onClick={() => void run('repair')}>
              修复监听组件
            </button>
          )}
          {!working && (
            <button className="ml-link" type="button" onClick={() => void open()}>
              <ShieldCheck size={17} />
              重新授权通知使用权
            </button>
          )}
        </>
      )}
      {(status.backgroundRestricted ||
        (!working && status.authorized && !status.connected && (status.oppo || stuck))) && (
        <>
          <p>
            {status.backgroundRestricted ? '系统报告后台活动受限。' : ''}
            {status.oppo
              ? '在 OPPO 的应用信息或设置里搜索「应用耗电管理」，检查是否允许 mewPA 后台活动。若有自启动选项，也请检查。'
              : '请在应用信息里检查后台运行限制。'}
          </p>
          <button type="button" className="ml-link" onClick={() => void open(true)}>
            <Smartphone size={17} />
            打开 mewPA 应用信息
          </button>
        </>
      )}
    </section>
  )
}
