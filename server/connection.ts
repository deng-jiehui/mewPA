import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// 失败后退避，服务期限和停止开关始终优先。换隧道不重建会话。
export function retryDelay(failures: number, expiresAt: number | null, now = Date.now()) {
  const remaining = expiresAt === null ? Infinity : Math.max(0, expiresAt - now)
  return Math.min(remaining, 60000, 1500 * 2 ** Math.min(6, Math.max(0, failures - 1)))
}

// 旧隧道退出和新地址就绪可能只差几毫秒。串行写入临时文件后原子替换，避免截断或残留。
export function protectedWriter(folder: string) {
  let last = Promise.resolve()
  return async (file: string, data: string | Buffer) => {
    if (!/^(?:status\.json|stop-trial\.cmd|pairing\.html|pairing\.png)$/.test(file))
      throw Error('未知试用文件')
    const target = join(folder, file),
      temp = target + '.next'
    const next = last.then(async () => {
      await writeFile(temp, data, { mode: 0o600 })
      await rename(temp, target)
    })
    last = next.catch(() => {})
    return next
  }
}
