import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { buildRelay } from '../server/relay'
import type { Fetcher } from '../src/core/http'

const origin = 'https://deng-jiehui.github.io'
const otherOrigin = 'https://appassets.androidplatform.net'
const invite = 'mew_i1_' + 'x'.repeat(43)
const second = 'mew_i1_' + 'y'.repeat(43)
const secret = 'fixture-api-only-not-for-the-device'
const chat = {
  model: 'test-1',
  messages: [{ role: 'user', content: '请只回答“已连接”。' }],
  max_tokens: 2304,
  stream: false,
}
const payload = {
  choices: [
    { message: { content: '已连接。', reasoning_content: 'not-for-device' }, finish_reason: 'stop' },
  ],
  debug: secret,
}
const headers = { origin, 'content-type': 'application/json' }
function fixture(t: TestContext, grant = 2, outbound?: Fetcher) {
  let time = 1770000000000
  const calls: { url: string; headers: Headers; body: string; redirect?: string }[] = []
  const server = buildRelay({
    apiKey: secret,
    model: 'test-1',
    upstream: 'https://gateway.example/v1',
    origins: [origin, otherOrigin],
    expiresAt: time + 3600000,
    now: () => time,
    accounts: [invite, second].map((code) => ({ invite: code, chats: grant, searches: 2 })),
    fetcher: async (url, init) => {
      calls.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: String(init?.body ?? ''),
        redirect: init?.redirect,
      })
      if (outbound) return outbound(url, init)
      if (String(url).startsWith('https://zh.wikipedia.org/w/api.php'))
        return Response.json({
          query: {
            pages: [
              {
                title: '西湖',
                fullurl: 'https://zh.wikipedia.org/wiki/Lake',
                extract: '西湖是浙江杭州的一处湖泊景区。',
              },
            ],
          },
        })
      if (String(url).startsWith('https://gateway.example/')) return Response.json(payload)
      return Response.json([])
    },
  })
  t.after(() => server.close())
  const post = (path: string, data: unknown, token?: string, site = origin) =>
    server.inject({
      method: 'POST',
      url: '/v1/' + path,
      headers: { ...headers, origin: site, ...(token ? { authorization: 'Bearer ' + token } : {}) },
      payload: JSON.stringify(data),
    })
  async function pair(code = invite, site = origin) {
    const res = await post('pair', { invite: code }, undefined, site)
    assert.equal(res.statusCode, 200)
    return res.json().token as string
  }
  return {
    server,
    calls,
    post,
    pair,
    expire: () => {
      time += 3600000
    },
  }
}
test('预检仅放行指定手机来源和授权头，来路不明的请求无法接触上游', async (t) => {
  const { server, calls, post } = fixture(t)
  const preflight = (site: string, requested = 'Authorization, Content-Type') =>
    server.inject({
      method: 'OPTIONS',
      url: '/v1/chat/completions',
      headers: {
        origin: site,
        'access-control-request-method': 'POST',
        'access-control-request-headers': requested,
      },
    })
  for (const site of [origin, otherOrigin]) {
    const res = await preflight(site)
    assert.equal(res.statusCode, 204)
    assert.equal(res.headers['access-control-allow-origin'], site)
    assert.match(String(res.headers['access-control-allow-headers']), /authorization/i)
    assert.match(String(res.headers['access-control-allow-methods']), /POST/)
    assert.equal(res.headers['access-control-allow-credentials'], undefined)
  }
  for (const site of ['null', origin + '.example.org', 'http://deng-jiehui.github.io', '']) {
    const denied = await preflight(site)
    assert.equal(denied.statusCode, 403)
    assert.equal(denied.headers['access-control-allow-origin'], undefined)
    assert.equal((await post('pair', { invite }, undefined, site)).statusCode, 403)
  }
  assert.equal((await preflight(origin, 'X-Other')).statusCode, 403)
  assert.equal((await post('chat/completions', chat)).statusCode, 401)
  assert.equal((await post('pair', { invite: invite + 'bad' })).statusCode, 401)
  assert.equal((await post('chat/completions', chat, invite)).statusCode, 401)
  assert.equal(calls.length, 0)
})
test('配对码独立于网关密钥，模型请求被固定到服务器配置并剔除未授权字段', async (t) => {
  const { calls, pair, post } = fixture(t)
  const key = await pair()
  assert.match(key, /^mew_s1_[a-zA-Z0-9_-]{43}$/)
  const res = await post('chat/completions', chat, key)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['access-control-allow-origin'], origin)
  assert.deepEqual(res.json().choices, [{ message: { content: '已连接。' }, finish_reason: 'stop' }])
  assert.equal(res.json().meter.chats, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://gateway.example/v1/chat/completions')
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ' + secret)
  assert.deepEqual(JSON.parse(calls[0].body), chat)
  assert.equal(calls[0].redirect, 'error')
  for (const s of [key, invite, secret, 'not-for-device']) assert.ok(!res.body.includes(s))
  assert.equal((await post('status', {}, key, otherOrigin)).statusCode, 401)
})
test('用户用量隔离，换手机即撤销旧会话，配对或退出不能重置用量', async (t) => {
  const { calls, pair, post } = fixture(t, 1)
  const a = await pair(),
    b = await pair(second)
  assert.equal((await post('chat/completions', chat, a)).statusCode, 200)
  assert.equal((await post('chat/completions', chat, a)).statusCode, 429)
  assert.equal((await post('status', {}, b)).json().meter.chats, 1)
  const replacement = await pair()
  assert.notEqual(a, replacement)
  assert.equal((await post('status', {}, a)).statusCode, 401)
  assert.equal((await post('chat/completions', chat, replacement)).statusCode, 429)
  assert.equal((await post('chat/completions', chat, b)).statusCode, 200)
  assert.equal((await post('disconnect', {}, b)).statusCode, 200)
  assert.equal((await post('status', {}, b)).statusCode, 401)
  assert.equal((await post('status', {}, await pair(second))).json().meter.chats, 0)
  assert.equal(calls.length, 2)
})
test('禁止任意地址、工具、未知模型和超长请求，不能上传自定义订阅，错误不回显', async (t) => {
  const { pair, post, calls } = fixture(t)
  const key = await pair()
  for (const patch of [
    { baseUrl: 'http://127.0.0.1/' },
    { model: 'alternative' },
    { stream: true },
    { max_tokens: 2305 },
    { tools: [] },
    { messages: [{ role: 'tool', content: 'ok' }] },
    { messages: [{ role: 'user', content: 'a'.repeat(18000) }] },
  ]) {
    assert.equal((await post('chat/completions', { ...chat, ...patch }, key)).statusCode, 400)
  }
  assert.equal(
    (await post('chat/completions', { ...chat, extra: 'a'.repeat(85000) }, key)).statusCode,
    413,
  )
  for (const patch of [
    { newsFeeds: ['https://internal.test/feeds'] },
    { query: 'http://127.0.0.1' },
    { query: '我的月簿支出' },
    { query: '不要联网' },
  ]) {
    assert.equal(
      (await post('search', { query: '西湖', deep: false, official: false, ...patch }, key)).statusCode,
      400,
    )
  }
  assert.ok((await post('status?code=' + key, {}, key)).statusCode >= 400)
  const unknown = await post('unknown/' + key, {}, key)
  assert.ok(unknown.statusCode >= 400)
  assert.ok(!unknown.body.includes(key))
  assert.equal((await post('status', {}, key)).json().meter.chats, 2)
  assert.equal(calls.length, 0)
})
test('联网搜索只请求内置公开来源，查询词与来源一起返回，不能携带网关授权', async (t) => {
  const { pair, post, calls } = fixture(t)
  const key = await pair()
  const result = await post('search', { query: '西湖', deep: false, official: false }, key)
  assert.equal(result.statusCode, 200)
  const { report, meter } = result.json()
  assert.equal(meter.searches, 1)
  assert.equal(meter.chats, 2)
  assert.deepEqual(report.queries, ['西湖'])
  assert.equal(report.evidence[0].title, '西湖')
  assert.ok(calls.length > 1)
  for (const c of calls) {
    assert.ok(['zh.wikipedia.org', 'api.mwmbl.org'].includes(new URL(c.url).hostname))
    assert.equal(c.headers.get('authorization'), null)
    assert.equal(c.redirect, 'error')
    assert.equal(c.body, '')
  }
})
test('失败消耗一次额度，不自动重试，不回传上游凭据或报错正文', async (t) => {
  const { post, calls, pair } = fixture(t, 1, async () => new Response(secret, { status: 502 }))
  const key = await pair()
  const failed = await post('chat/completions', chat, key)
  assert.equal(failed.statusCode, 502)
  assert.ok(!failed.body.includes(secret))
  assert.equal((await post('chat/completions', chat, key)).statusCode, 429)
  assert.equal(calls.length, 1)
})
test('过期后配对和已有授权同时停止，额度无法并发透支', async (t) => {
  const { pair, post, calls, expire } = fixture(t, 1)
  const key = await pair()
  const res = await Promise.all([
    post('chat/completions', chat, key),
    post('chat/completions', chat, key),
  ])
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 429])
  assert.equal(calls.length, 1)
  expire()
  assert.equal((await post('pair', { invite })).statusCode, 410)
  assert.equal(
    (await post('search', { query: '北京', deep: false, official: false }, key)).statusCode,
    410,
  )
  assert.equal(calls.length, 1)
})
