import { type FastifyRequest } from 'fastify'
import { buildAPI, fail } from './http'
import { z } from 'zod'
import { fresh } from '../src/core/state'
import { NetworkError, readJSON, trustedEndpoint, type Fetcher } from '../src/core/http'
import { isPrivateQuery } from '../src/core/agent'
import { planQueries, webSearch } from '../src/core/search'
import { visionPayload, visionSchema } from '../src/core/multimodal'
import { decodePCM } from './voice/recognize'
import { DeviceAccess, type Grant } from './access'
import { Generations } from './generations'
import { documentLimits } from '../src/core/fileWire'
import { agentRequest, streamAgent } from '../src/core/fileToolWire'
import { streamCompletion } from '../src/core/stream'

export interface RelayOptions {
  model: string
  upstream: string
  apiKey: string
  vision?: boolean
  streaming?: boolean
  fileTools?: boolean
  transcribe?: (samples: Float32Array, signal: AbortSignal) => Promise<string>
  accounts: Grant[]
  origins: string[]
  expiresAt: number | null
  fetcher?: Fetcher
  now?: () => number
}
const paths = new Set([
  '/v1/pair',
  '/v1/status',
  '/v1/disconnect',
  '/v1/chat/completions',
  '/v1/search',
  '/v1/vision',
  '/v1/transcribe',
])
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
const chatPayload = (stream: boolean, document = false) =>
  z
    .strictObject({
      model: z.string().min(1).max(120),
      stream: z.literal(stream),
      max_tokens: z.number().int().min(1).max(2304),
      messages: z
        .array(
          z.strictObject({
            role: z.enum(['system', 'user', 'assistant']),
            content: z
              .string()
              .min(1)
              .max(document ? documentLimits.message : 16000),
          }),
        )
        .min(document ? 3 : 1)
        .max(document ? documentLimits.parts : 10),
    })
    .refine(
      (d) =>
        d.messages.at(-1)?.role === 'user' &&
        (document
          ? d.messages.every((m, i) => m.role === (i === 0 ? 'system' : 'user')) &&
            d.messages[0].content.length <= 2048 &&
            d.messages.at(-1)!.content.length <= 3100
          : d.messages.every((m, i) => i === 0 || m.role !== 'system')) &&
        d.messages.reduce((n, m) => n + m.content.length, 0) <=
          (document ? documentLimits.total : 22000),
    )
const chatSchema = chatPayload(false)
const streamRequest = z.union([
  z.strictObject({ op: z.literal('start'), id: z.uuid(), fileAgent: agentRequest }),
  z.strictObject({ op: z.literal('start'), id: z.uuid(), chat: chatPayload(true) }),
  z.strictObject({ op: z.literal('start'), id: z.uuid(), document: chatPayload(true, true) }),
  z.strictObject({ op: z.literal('start'), id: z.uuid(), vision: visionSchema }),
  z.strictObject({ op: z.literal('read'), id: z.uuid(), offset: z.number().int().min(0).max(18000) }),
  z.strictObject({ op: z.literal('stop'), id: z.uuid() }),
])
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
    (expiresAt !== null &&
      (!Number.isSafeInteger(expiresAt) || expiresAt <= now() || expiresAt > 8640000000000000)) ||
    !options.accounts.length ||
    new Set(options.accounts.map((g) => g.invite)).size !== options.accounts.length
  )
    throw Error('服务配置无效')
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions'
  const accounts = options.accounts.map((a) => new DeviceAccess(a))
  const send = options.fetcher ?? fetch
  const connection = {
    ...(options.accounts.length === 1 && options.accounts[0].addressId
      ? { directory: options.accounts[0].addressId }
      : {}),
    model,
    expiresAt,
    ...(options.vision ? { vision: true } : {}),
    ...(options.streaming ? { streaming: true, longFiles: true } : {}),
    ...(options.streaming && options.fileTools ? { fileTools: true } : {}),
    ...(options.transcribe ? { voice: true } : {}),
  }
  const app = buildAPI(options, options.streaming ? new Set([...paths, '/v1/stream']) : paths)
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
    if (expiresAt !== null && now() >= expiresAt) return fail(reply, 410)
    const form = z.strictObject({ invite: z.string().max(80) }).safeParse(req.body)
    const a = form.success ? accounts.find((a) => a.accepts(form.data.invite)) : undefined
    if (!a) return fail(reply, 401)
    return { token: a.replace(req.headers.origin!), connection }
  })
  if (options.streaming) {
    const pools = new WeakMap<AbortSignal, Generations>()
    app.post('/v1/stream', { bodyLimit: 2_600_000 }, async (req, reply) => {
      const lease = authorize(req)?.signal
      if (!lease || lease.aborted) return fail(reply, 401)
      const command = streamRequest.safeParse(req.body).data
      if (!command) return fail(reply, 400)
      let pool = pools.get(lease)
      if (!pool) {
        pool = new Generations(lease)
        pools.set(lease, pool)
      }
      try {
        if (command.op === 'stop') {
          pool.stop(command.id)
          return { connection }
        }
        if (command.op === 'read')
          return { connection, ...(await pool.read(command.id, command.offset)) }
        const input =
          'fileAgent' in command
            ? options.fileTools && (options.vision || !command.fileAgent.images.length)
              ? command.fileAgent
              : undefined
            : 'chat' in command
              ? command.chat
              : 'document' in command
                ? command.document
                : options.vision && !command.vision.receipt
                  ? visionPayload(model, command.vision)
                  : undefined
        if (
          !input ||
          input.model !== model ||
          ('chat' in command && Buffer.byteLength(JSON.stringify(input)) > 65536) ||
          ('document' in command && Buffer.byteLength(JSON.stringify(input)) > documentLimits.bytes)
        )
          return fail(reply, 400)
        const chunk = await pool.start(command.id, (show, signal) => {
          const effective =
            expiresAt === null
              ? signal
              : AbortSignal.any([
                  signal,
                  AbortSignal.timeout(Math.min(120000, Math.max(1, expiresAt - now()))),
                ])
          if ('fileAgent' in command)
            return streamAgent(send, base, apiKey, command.fileAgent, show, effective)
          return streamCompletion(
            send,
            url,
            { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
            input,
            show,
            effective,
            apiKey,
          )
        })
        return { connection, ...chunk }
      } catch (error) {
        return fail(reply, error instanceof NetworkError ? error.status : 502)
      }
    })
  }
  // 请求体收齐后再验证。传输过程中若用户换了设备，旧请求不再有效。
  for (const path of [
    '/v1/status',
    '/v1/disconnect',
    '/v1/search',
    '/v1/vision',
    '/v1/transcribe',
    '/v1/chat/completions',
  ]) {
    app.post(
      path,
      { bodyLimit: path === '/v1/vision' || path === '/v1/transcribe' ? 2_600_000 : 65536 },
      async (req, reply) => {
        const account = authorize(req)
        if (!account) return fail(reply, 401)
        if (expiresAt !== null && now() >= expiresAt) return fail(reply, 410)
        if (path === '/v1/status' || path === '/v1/disconnect') {
          if (!z.strictObject({}).safeParse(req.body).success) return fail(reply, 400)
          if (path === '/v1/disconnect') account.revoke()
          return { connection }
        }
        const search = path === '/v1/search'
        const image = path === '/v1/vision'
        const audio = path === '/v1/transcribe'
        let samples: Float32Array | undefined
        const query = search ? searchSchema.safeParse(req.body).data : undefined
        const pictures = image ? visionSchema.safeParse(req.body).data : undefined
        const chat = path === '/v1/chat/completions' ? chatSchema.safeParse(req.body).data : undefined
        if (audio) {
          if (!options.transcribe) return fail(reply, 503)
          const voice = z.strictObject({ pcm: z.string() }).safeParse(req.body)
          if (!voice.success) return fail(reply, 400)
          try {
            samples = decodePCM(voice.data.pcm)
          } catch {
            return fail(reply, 400)
          }
        } else if (image) {
          if (!options.vision) return fail(reply, 503)
          if (!pictures) return fail(reply, 400)
        } else if (search) {
          if (!query || isPrivateQuery(query.query) || !planQueries(query.query).length)
            return fail(reply, 400)
        } else if (!chat || chat.model !== model) return fail(reply, 400)
        const access = account.signal
        if (!access) return fail(reply, 401)
        const closed = new AbortController()
        const cancel = () => closed.abort()
        reply.raw.once('close', cancel)
        const timeout = AbortSignal.timeout(
          Math.max(
            1,
            Math.min(expiresAt === null ? Infinity : expiresAt - now(), search ? 22500 : 48000),
          ),
        )
        const signal = AbortSignal.any([access, closed.signal, timeout])
        try {
          if (samples && options.transcribe) {
            const text = (await options.transcribe(samples, signal)).trim()
            signal.throwIfAborted()
            if (!text || text.length > 3000) return fail(reply, 422)
            return { connection, text }
          }
          if (query) {
            const report = await webSearch(query.query, fresh().settings, {
              deep: query.deep,
              official: query.official,
              now: now(),
              signal,
              fetcher: publicFetch,
            })
            signal.throwIfAborted()
            return { connection, report }
          }
          // 不转发客户端请求头，不接受任意 URL，不跟随跳转。只回传可见的答案。
          const data = await readJSON(
            send,
            url,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
              body: JSON.stringify(pictures ? visionPayload(model, pictures) : chat),
            },
            signal,
            49000,
          )
          signal.throwIfAborted()
          const text = output.parse(data).choices[0].message.content
          if (text.includes(apiKey) || /<think>/i.test(text)) return fail(reply, 502)
          if (pictures) return { connection, text }
          return {
            connection,
            choices: [{ message: { content: text }, finish_reason: 'stop' }],
          }
        } catch (error) {
          if (error instanceof NetworkError && error.status === 429) return fail(reply, 429)
          return fail(reply, access.aborted ? 401 : timeout.aborted ? 504 : 502)
        } finally {
          reply.raw.removeListener('close', cancel)
        }
      },
    )
  }
  app.addHook('onClose', async () => {
    for (const account of accounts) account.close()
  })
  return app
}
