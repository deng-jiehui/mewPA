import { NetworkError } from '../src/core/http'
import type { ShowText } from '../src/core/stream'

type Generate = (show: ShowText, signal: AbortSignal) => Promise<string>

// 隧道会缓冲整条 HTTP 响应。模型保持一条 SSE 连接，手机使用独立加密请求按偏移取增量。
export class Generations {
  private jobs = new Map<string, Generation>()
  private closed = new Map<string, number>()

  constructor(private readonly access: AbortSignal) {
    access.addEventListener(
      'abort',
      () => {
        for (const job of this.jobs.values()) job.stop()
        this.jobs.clear()
        this.closed.clear()
      },
      { once: true },
    )
  }
  private remember(id: string) {
    const now = Date.now()
    for (const [key, until] of this.closed) {
      if (until > now) break
      this.closed.delete(key)
    }
    this.closed.set(id, now + 150000)
  }
  stop(id: string) {
    this.jobs.get(id)?.stop()
    this.jobs.delete(id)
    // 停止消息可能先于较大的图片请求到达。
    this.remember(id)
  }
  start(id: string, generate: Generate) {
    if (this.access.aborted) throw new NetworkError(401, '配对已撤销')
    if (this.jobs.has(id) || (this.closed.get(id) ?? 0) > Date.now())
      throw new NetworkError(409, '重复请求')
    const job = new Generation(() => this.stop(id))
    this.jobs.set(id, job)
    job.start(generate)
    return this.read(id, 0)
  }
  async read(id: string, offset: number) {
    const job = this.jobs.get(id)
    if (!job) throw new NetworkError(404, '请求已结束')
    try {
      const part = await job.read(offset)
      if (this.access.aborted) throw new NetworkError(401, '配对已撤销')
      if (part.done) this.stop(id)
      return { id, ...part }
    } catch (error) {
      if (job.ended) this.stop(id)
      if (this.access.aborted) throw new NetworkError(401, '配对已撤销')
      throw error
    }
  }
}
class Generation {
  private body = ''
  private cursor = 0
  private ctl = new AbortController()
  private wake?: () => void
  private idle?: NodeJS.Timeout
  private failure = 0
  ended = false
  constructor(private readonly dispose: () => void) {}
  private touch() {
    clearTimeout(this.idle)
    this.idle = setTimeout(this.dispose, 35000)
    this.idle.unref()
  }
  start(generate: Generate) {
    this.touch()
    void generate((text) => {
      if (this.ctl.signal.aborted) return
      this.body = text
      this.wake?.()
    }, this.ctl.signal)
      .then(
        (answer) => {
          if (!this.ctl.signal.aborted) this.body = answer
        },
        (error) => {
          this.failure =
            error instanceof NetworkError && [400, 413, 422, 429].includes(error.status)
              ? error.status
              : 502
        },
      )
      .finally(() => {
        this.ended = true
        this.wake?.()
      })
  }
  stop() {
    clearTimeout(this.idle)
    this.ctl.abort()
    this.failure = 409
    this.ended = true
    this.body = ''
    this.wake?.()
  }
  async read(offset: number) {
    if (offset !== this.cursor || this.wake) throw new NetworkError(409, '增量位置错误')
    this.touch()
    if (!this.ended && this.body.length === offset) {
      await new Promise<void>((ok) => {
        const timer = setTimeout(() => this.wake?.(), 6000)
        this.wake = () => {
          clearTimeout(timer)
          this.wake = undefined
          ok()
        }
      })
    }
    if (this.failure) throw new NetworkError(this.failure, '生成已结束')
    const delta = this.body.slice(offset)
    this.cursor = this.body.length
    return { offset, delta, done: this.ended }
  }
}
