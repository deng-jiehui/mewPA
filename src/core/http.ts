export type Fetcher = (input: RequestInfo | URL, options?: RequestInit) => Promise<Response>
export class NetworkError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
export function trustedEndpoint(value: string) {
  let u: URL
  try {
    u = new URL(value.trim())
  } catch {
    throw Error('请填写完整的 HTTPS 地址')
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (
    (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error('地址须为 HTTPS，不能带凭据、参数或片段')
  return u.href.replace(/\/+$/, '')
}

// 请求与站点登录态隔离，超时也覆盖读取响应体的过程。只接收有界文本。
export async function readText(
  fetcher: Fetcher,
  url: string,
  init: RequestInit = {},
  signal?: AbortSignal,
  timeout = 10500,
): Promise<string> {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError')
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, timeout)
  const cap = 1_500_000
  try {
    const response = await fetcher(url, {
      ...init,
      signal: controller.signal,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw new NetworkError(response.status, '服务返回 HTTP ' + response.status)
    if (!response.body || Number(response.headers.get('content-length') || 0) > cap)
      throw Error('响应为空或超出大小限制')
    const reader = response.body.getReader()
    let raw = '',
      size = 0
    const decode = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > cap) {
        await reader.cancel()
        throw Error('数据过大')
      }
      raw += decode.decode(value, { stream: true })
    }
    return raw + decode.decode()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

export async function readJSON(...args: Parameters<typeof readText>): Promise<unknown> {
  return JSON.parse(await readText(...args))
}
