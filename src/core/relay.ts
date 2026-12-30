import { z } from 'zod'
import { NetworkError, readJSON, type Fetcher } from './http'
import { safeLink } from './webText'
import type { SearchReport } from './search'

export const phoneApp = 'https://deng-jiehui.github.io/mewPA/'
const trustedHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:trycloudflare\.com|tunnelmole\.net)$/
const codePattern = /^mew_i1_[a-zA-Z0-9_-]{43}$/
const tokenPattern = /^mew_s1_[a-zA-Z0-9_-]{43}$/
export type Invitation = { endpoint: string; invite: string }
export const connection = z.object({
  directory: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  voice: z.boolean().optional(),
  vision: z.boolean().optional(),
  streaming: z.boolean().optional(),
  longFiles: z.boolean().optional(),
  fileTools: z.boolean().optional(),
  expiresAt: z.number().int().positive().max(8640000000000000).nullable(),
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/),
})
export type RelaySession = z.infer<typeof connection> & {
  endpoint: string
  token: string
  since: number
  transport: Fetcher
}
export interface RelayOptions {
  onText?: (text: string) => void
  relay?: RelaySession
  signal?: AbortSignal
  fetcher?: Fetcher
}

export function checkBase(endpoint: string) {
  const u = new URL(endpoint)
  if (!trustedHost.test(u.hostname) || endpoint !== 'https://' + u.hostname + '/v1')
    throw Error('配对地址无效')
  return u.hostname
}
export function makeLink(origin: string, invite: string) {
  const domain = checkBase(origin + '/v1')
  if (!codePattern.test(invite)) throw Error('无效的配对凭证')
  return phoneApp + '#connect=' + domain + '.' + invite
}
export function parsePair(text: string): Invitation | undefined {
  const trimmed = text.trim()
  const prefix = phoneApp + (trimmed.startsWith(phoneApp + '#connect=') ? '#connect=' : '#pair=')
  if (!trimmed.startsWith(prefix) || trimmed.length > 250) return
  const tail = trimmed.slice(prefix.length)
  const cut = tail.lastIndexOf('.')
  const domain = tail.slice(0, cut),
    invite = tail.slice(cut + 1)
  if (cut < 1 || !trustedHost.test(domain) || !codePattern.test(invite)) return
  return { endpoint: 'https://' + domain + '/v1', invite }
}
export function consumePair(url: URL, replace: (relative: string) => void) {
  if (!/^#(?:connect|pair)=/.test(url.hash)) return
  const canonical = url.href.startsWith(phoneApp + 'index.html#') ? new URL(phoneApp + url.hash) : url
  const invitation = parsePair(canonical.href)
  replace(canonical.pathname)
  return invitation
}
export async function pairPhone(
  invitation: Invitation,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
): Promise<RelaySession> {
  const { endpoint, invite } = invitation
  checkBase(endpoint)
  if (!codePattern.test(invite)) throw Error('配对凭证格式无效')
  const { channelKey, phoneTransport } = await import('./phoneWire')
  const transport = phoneTransport(endpoint, await channelKey(invite), fetcher)
  const data = await readJSON(
    transport,
    endpoint + '/pair',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite }),
    },
    signal,
    15000,
  )
  const { connection: info, token } = z
    .object({ connection, token: z.string().regex(tokenPattern) })
    .parse(data)
  return { ...info, token, endpoint, since: Date.now(), transport }
}
type Action =
  'stream' | 'transcribe' | 'vision' | 'status' | 'disconnect' | 'search' | 'chat/completions'
export async function relayCall(session: RelayOptions, action: Action, body: unknown) {
  const r = session.relay
  if (!r || !tokenPattern.test(r.token)) throw new NetworkError(401, '请重新配对')
  checkBase(r.endpoint)
  if (
    !['status', 'disconnect', 'search', 'chat/completions', 'transcribe', 'vision', 'stream'].includes(
      action,
    )
  )
    throw Error('服务操作无效')
  const data = await readJSON(
    r.transport,
    r.endpoint + '/' + action,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + r.token },
      body: JSON.stringify(body),
    },
    session.signal,
    ['chat/completions', 'transcribe', 'vision'].includes(action)
      ? 55000
      : action === 'stream'
        ? 20000
        : action === 'search'
          ? 26500
          : 9000,
  )
  const { connection: info } = z.object({ connection }).parse(data)
  if (info.model !== r.model || info.expiresAt !== r.expiresAt) throw Error('会话已更换')
  return data
}
const packet = z.object({
  id: z.uuid(),
  offset: z.number().int().min(0),
  delta: z.string().max(18000),
  done: z.boolean(),
})
export async function streamRelay(
  session: RelayOptions,
  task: { chat: object } | { vision: object } | { document: object } | { fileAgent: object },
) {
  const id = crypto.randomUUID()
  const { signal } = session
  signal?.throwIfAborted()
  let stopped = false,
    finished = false
  const cancel = () => {
    if (stopped || finished) return
    stopped = true
    void relayCall({ relay: session.relay }, 'stream', { op: 'stop', id }).catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    let answer = ''
    let next: object = { op: 'start', id, ...task }
    for (;;) {
      signal?.throwIfAborted()
      const data = await relayCall(session, 'stream', next)
      signal?.throwIfAborted()
      const chunk = packet.parse(data)
      if (
        chunk.id !== id ||
        chunk.offset !== answer.length ||
        answer.length + chunk.delta.length > 18000
      )
        throw Error('回答片段不连续')
      if (chunk.delta) {
        answer += chunk.delta
        if (/<\/?think>/i.test(answer)) throw Error('模型返回内容无效')
        session.onText?.(answer)
      }
      if (chunk.done) {
        finished = true
        if (!answer.trim()) throw Error('未收到完整正文')
        return answer.trim()
      }
      next = { op: 'read', id, offset: answer.length }
    }
  } catch (e) {
    cancel()
    signal?.throwIfAborted()
    throw e
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
export function relayMessage(e: unknown) {
  if (e instanceof NetworkError) {
    if (e.status === 401) return '配对已失效'
    if (e.status === 410) return '试用已到期'
    if (e.status === 429) return '上游限流（HTTP 429）'
    if (e.status === 422) return '未识别到语音'
    if (e.status === 503) return '服务未启用'
    if (e.status === 403) return '未获授权'
    if (e.status === 400 || e.status === 413) return '请求无效'
    if (e.status === 502 || e.status === 504) return '上游无响应'
  }
  return '电脑未连接'
}
const evidence = z
  .object({
    title: z.string().max(150),
    host: z.string().max(253),
    url: z.string().max(1700),
    snippet: z.string().max(660),
    engine: z.string().max(80),
    date: z.string().max(50).optional(),
    kind: z.enum(['excerpt', 'summary', 'paper', 'news']),
  })
  .refine((s) => safeLink(s.url) === s.url && new URL(s.url).hostname === s.host)
const report = z.object({
  at: z.number().int().nonnegative(),
  queries: z.array(z.string().max(210)).max(3),
  warnings: z.array(z.string().max(600)).max(16),
  channels: z
    .array(
      z.object({ name: z.string().max(256), count: z.number().int().nonnegative(), ok: z.boolean() }),
    )
    .max(12),
  evidence: z.array(evidence).max(8),
})
export function readRelayReport(data: unknown): SearchReport {
  return z.object({ report }).parse(data).report
}
