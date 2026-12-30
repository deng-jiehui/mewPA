import { z } from 'zod'
import { channelKey, openFrame, seal } from '../src/core/phoneWire'
import { buildRelay, type RelayOptions } from './relay'
import { buildAPI, fail } from './http'
import type { Grant } from './access'

const message = z.strictObject({
  operation: z.enum([
    'pair',
    'status',
    'chat/completions',
    'stream',
    'search',
    'disconnect',
    'vision',
    'transcribe',
  ]),
  authorization: z.string().max(88),
  payload: z.record(z.string(), z.unknown()),
})

export function buildPhone(opts: Omit<RelayOptions, 'accounts'> & Grant) {
  const { invite, lease, saveLease, addressId, ...settings } = opts
  const local = buildRelay({
    ...settings,
    streaming: true,
    accounts: [{ invite, lease, saveLease, addressId }],
  })
  const key = channelKey(invite)
  const used = new Map<string, number>()
  // 只有加密传输层监听端口。业务路由在进程内分发，不开放第二个端口。
  const publicApp = buildAPI(opts, new Set(['/v1/phone']), 3_600_000)
  publicApp.post('/v1/phone', async (req, reply) => {
    let opened
    try {
      opened = await openFrame(await key, 'phone', req.body)
    } catch {
      return fail(reply, 401)
    }
    const now = Date.now()
    // 按写入顺序移除过期标识，不重复扫描仍在有效期内的请求。
    for (const [id, end] of used) {
      if (now < end) break
      used.delete(id)
    }
    if (used.has(opened.id)) return fail(reply, 409)
    used.set(opened.id, now + 210000)
    const input = message.safeParse(opened.content)
    if (!input.success) return fail(reply, 400)
    const { operation, authorization, payload } = input.data
    const controller = new AbortController()
    const stop = () => controller.abort()
    reply.raw.once('close', stop)
    try {
      const result = await local.inject({
        url: '/v1/' + operation,
        method: 'POST',
        headers: { origin: req.headers.origin!, 'content-type': 'application/json', authorization },
        payload: JSON.stringify(payload),
        signal: controller.signal,
      })
      const frame = await seal(await key, 'computer', opened.id, {
        status: result.statusCode,
        body: result.json(),
      })
      return { frame }
    } finally {
      reply.raw.removeListener('close', stop)
    }
  })
  publicApp.addHook('onClose', async () => {
    used.clear()
    await local.close()
  })
  return publicApp
}
