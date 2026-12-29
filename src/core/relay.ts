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
  voice: z.boolean().optional(),
  vision: z.boolean().optional(),
  expiresAt: z.number().int().positive().max(8640000000000000),
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/),
})
export type RelaySession = z.infer<typeof connection> & {
  endpoint: string
  token: string
  since: number
  transport: Fetcher
}
export interface RelayOptions {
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
type Action = 'transcribe' | 'vision' | 'status' | 'disconnect' | 'search' | 'chat/completions'
export async function relayCall(session: RelayOptions, action: Action, body: unknown) {
  const r = session.relay
  if (!r || !tokenPattern.test(r.token)) throw new NetworkError(401, '请重新配对')
  checkBase(r.endpoint)
  if (!['status', 'disconnect', 'search', 'chat/completions', 'transcribe', 'vision'].includes(action))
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
      : action === 'search'
        ? 26500
        : 9000,
  )
  const { connection: info } = z.object({ connection }).parse(data)
  if (info.model !== r.model || info.expiresAt !== r.expiresAt) throw Error('会话已更换')
  return data
}
export function relayMessage(e: unknown) {
  if (e instanceof NetworkError) {
    if (e.status === 401) return '配对凭证无效或已在其他页面连接，请重新扫码配对。'
    if (e.status === 410) return '本次试用已到期，请在电脑上重新启动服务。'
    if (e.status === 429) return '上游服务暂时拒绝了请求（HTTP 429），请稍后再试。'
    if (e.status === 422) return '没有识别到清晰的语音，请靠近麦克风再试。'
    if (e.status === 503) return '电脑服务未启用此功能，请更新后重新配对。'
    if (e.status === 403) return '此页面未获授权，请使用电脑上的配对二维码。'
    if (e.status === 400 || e.status === 413) return '问题不符合服务要求，请缩短内容并去除私人信息。'
    if (e.status === 502 || e.status === 504) return '电脑或上游服务暂时无响应，请稍后再试。'
  }
  return '未能连上电脑，请确认电脑在线且试用服务仍在运行。'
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
