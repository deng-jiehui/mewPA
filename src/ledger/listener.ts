import type { NativeStatus } from './android-bridge'

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

// Android 只确认收到重绑申请；必须读到实际连接状态才能显示成功。
export async function waitForListener(
  status: () => Promise<NativeStatus>,
  signal: AbortSignal,
  wait = sleep,
) {
  const started = Date.now()
  for (let i = 0; ; i++) {
    signal.throwIfAborted()
    const current = await status()
    signal.throwIfAborted()
    if (
      current.connected ||
      !current.enabled ||
      !current.authorized ||
      current.listener === 'failed' ||
      current.listener === 'timeout' ||
      i >= 12 ||
      Date.now() - started >= 6700
    )
      return current
    await wait(550, signal)
  }
}
