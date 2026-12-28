import Fastify, { type FastifyReply } from 'fastify'

interface Policy {
  origins: string[]
  expiresAt: number
  now?: () => number
}
export const fail = (reply: FastifyReply, status: number) => reply.code(status).send({ error: status })

export function buildAPI(
  { origins: allowed, expiresAt, now = Date.now }: Policy,
  paths: Set<string>,
  bodyLimit = 65536,
) {
  const origins = new Set(allowed)
  for (const o of origins)
    if (new URL(o).origin !== o || !o.startsWith('https://')) throw Error('只允许确定的 HTTPS 来源')
  const app = Fastify({
    logger: false,
    trustProxy: false,
    bodyLimit,
    requestTimeout: 15000,
    connectionTimeout: 60000,
    keepAliveTimeout: 5000,
    exposeHeadRoutes: false,
  })
  let windowAt = now(),
    count = 0
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Vary', 'Origin')
    if (req.method === 'GET' && req.url === '/healthz') return
    if (!paths.has(req.url)) return fail(reply, 404)
    const origin = req.headers.origin
    if (!origin || !origins.has(origin)) return fail(reply, 403)
    reply.header('Access-Control-Allow-Origin', origin)
    if (req.method === 'OPTIONS') {
      const names = String(req.headers['access-control-request-headers'] ?? '')
        .toLowerCase()
        .split(',')
        .map((v) => v.trim())
      if (
        req.headers['access-control-request-method'] !== 'POST' ||
        names.some((name) => !['authorization', 'content-type', ''].includes(name))
      )
        return fail(reply, 403)
      return reply
        .header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        .header('Access-Control-Allow-Methods', 'POST')
        .header('Access-Control-Max-Age', '300')
        .code(204)
        .send()
    }
    if (req.method !== 'POST') return fail(reply, 405)
    if (now() >= expiresAt) return fail(reply, 410)
    if (now() - windowAt >= 60000) {
      windowAt = now()
      count = 0
    }
    if (++count > 120) return fail(reply, 429)
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return fail(reply, 415)
  })
  app.setNotFoundHandler((_req, r) => fail(r, 404))
  app.setErrorHandler((err, _req, r) => {
    const code = err && typeof err === 'object' && 'statusCode' in err ? Number(err.statusCode) : 500
    return fail(r, [400, 413, 415].includes(code) ? code : 500)
  })
  app.get('/healthz', async () => ({ ok: true }))
  app.options('/v1/*', async (_req, r) => fail(r, 403))
  return app
}
