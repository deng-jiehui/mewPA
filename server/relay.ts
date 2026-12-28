import { type FastifyRequest } from 'fastify'
import { buildAPI, fail } from './http'
import { z } from 'zod'
import { fresh } from '../src/core/state'
import { readJSON, trustedEndpoint, type Fetcher } from '../src/core/http'
import { isPrivateQuery } from '../src/core/agent'
import { planQueries, webSearch } from '../src/core/search'
import { Allowance, type Grant } from './limits'

export interface RelayOptions {
  model: string
  upstream: string
  apiKey: string
  accounts: Grant[]
  origins: string[]
  expiresAt: number
  fetcher?: Fetcher
  now?: () => number
}
const paths = new Set(['/v1/pair', '/v1/status', '/v1/disconnect', '/v1/chat/completions', '/v1/search'])
const publicSources = new Set([
  'api.mwmbl.org',
  'zh.wikipedia.org',
  'en.wikipedia.org',
  'zh.wikinews.org',
  'en.wikinews.org',
  'api.crossref.org',
  'api.datacite.org',
  'www.nasa.gov',
  'api.spaceflightnewsapi.net',
  'www.chinanews.com.cn',
])
const chatSchema = z
  .strictObject({
    model: z.string().min(1).max(120),
    stream: z.literal(false),
    max_tokens: z.number().int().min(1).max(2304),
    messages: z
      .array(
        z.strictObject({
          role: z.enum(['system', 'user', 'assistant']),
          content: z.string().min(1).max(16000),
        }),
      )
      .min(1)
      .max(10),
  })
  .refine(
    (d) =>
      d.messages.at(-1)?.role === 'user' &&
      d.messages.every((m, i) => i === 0 || m.role !== 'system') &&
      d.messages.reduce((n, m) => n + m.content.length, 0) <= 22000,
  )
const searchSchema = z.strictObject({
  query: z.string().trim().min(1).max(500),
  deep: z.boolean(),
  official: z.boolean(),
})
const output = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().trim().min(1).max(18000),
          refusal: z.nullish(z.literal('')),
          tool_calls: z.array(z.unknown()).max(0).nullish(),
        }),
        finish_reason: z.literal('stop').nullish(),
      }),
    )
    .min(1),
})

export function buildRelay(options: RelayOptions) {
  const { model, apiKey, expiresAt } = options
  const now = options.now ?? Date.now
  const base = trustedEndpoint(options.upstream)
  if (
    !base.startsWith('https://') ||
    !model.trim() ||
    model.length > 120 ||
    !apiKey.trim() ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now() ||
    !options.accounts.length ||
    new Set(options.accounts.map((g) => g.invite)).size !== options.accounts.length
  )
    throw Error('服务配置无效')
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions'
  const accounts = options.accounts.map((a) => new Allowance(a))
  const send = options.fetcher ?? fetch
  const status = (a: Allowance) => ({ model, expiresAt, ...a.balance() })
  const app = buildAPI(options, paths)
  const publicFetch: Fetcher = async (url, init) => {
    const u = new URL(String(url))
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      !publicSources.has(u.hostname) ||
      (init?.method && init.method !== 'GET')
    )
      throw Error('只允许内置搜索源')
    return send(u.href, {
      method: 'GET',
      headers: { 'User-Agent': 'mewPA/1.0 (https://github.com/deng-jiehui/mewPA)' },
      redirect: 'error',
      credentials: 'omit',
      signal: init?.signal,
    })
  }
  function authorize(req: FastifyRequest) {
    const token = req.headers.authorization?.match(/^Bearer (mew_s1_[\w-]{43})$/)?.[1]
    return token ? accounts.find((a) => a.permits(token, req.headers.origin ?? '')) : undefined
  }
  app.post('/v1/pair', async (req, reply) => {
    if (now() >= expiresAt) return fail(reply, 410)
    const form = z.strictObject({ invite: z.string().max(80) }).safeParse(req.body)
    const a = form.success ? accounts.find((a) => a.accepts(form.data.invite)) : undefined
    if (!a) return fail(reply, 401)
    return { token: a.replace(req.headers.origin!), meter: status(a) }
  })
  // 解析请求体后再次验证。若用户在传输过程中换了设备，旧请求不能继续操作。
  for (const path of ['/v1/status', '/v1/disconnect', '/v1/search', '/v1/chat/completions']) {
    app.post(path, async (req, reply) => {
      const account = authorize(req)
      if (!account) return fail(reply, 401)
      if (now() >= expiresAt) return fail(reply, 410)
      if (path === '/v1/status' || path === '/v1/disconnect') {
        if (!z.strictObject({}).safeParse(req.body).success) return fail(reply, 400)
        if (path === '/v1/disconnect') account.revoke()
        return { meter: status(account) }
      }
      const search = path === '/v1/search'
      const query = search ? searchSchema.safeParse(req.body).data : undefined
      const chat = !search ? chatSchema.safeParse(req.body).data : undefined
      if (
        search
          ? !query || isPrivateQuery(query.query) || !planQueries(query.query).length
          : !chat || chat.model !== model
      )
        return fail(reply, 400)
      const access = account.start(search ? 'searches' : 'chats', now())
      if (!access) return fail(reply, 429)
      const closed = new AbortController()
      const cancel = () => closed.abort()
      reply.raw.once('close', cancel)
      const timeout = AbortSignal.timeout(
        Math.max(1, Math.min(expiresAt - now(), search ? 22500 : 48000)),
      )
      const signal = AbortSignal.any([access, closed.signal, timeout])
      try {
        if (query) {
          const report = await webSearch(query.query, fresh().settings, {
            deep: query.deep,
            official: query.official,
            now: now(),
            signal,
            fetcher: publicFetch,
          })
          signal.throwIfAborted()
          return { meter: status(account), report }
        }
        // 不转发客户端请求头，不接受任意 URL，不跟随跳转。只回传可见的答案。
        const data = await readJSON(
          send,
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
            body: JSON.stringify(chat),
          },
          signal,
          49000,
        )
        signal.throwIfAborted()
        const text = output.parse(data).choices[0].message.content
        if (text.includes(apiKey) || /<think>/i.test(text)) return fail(reply, 502)
        return {
          meter: status(account),
          choices: [{ message: { content: text }, finish_reason: 'stop' }],
        }
      } catch {
        return fail(reply, access.aborted ? 401 : timeout.aborted ? 504 : 502)
      } finally {
        account.done()
        reply.raw.removeListener('close', cancel)
      }
    })
  }
  app.addHook('onClose', async () => {
    for (const account of accounts) account.revoke()
  })
  return app
}
