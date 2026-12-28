import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { buildPhone } from '../server/phone'
import { issueInvite } from '../server/access'
import { makeLink, pairPhone, parsePair, relayCall } from '../src/core/relay'
import type { Fetcher } from '../src/core/http'
import { fresh } from '../src/core/state'
import { runAgent } from '../src/core/agent'

const origin = 'https://deng-jiehui.github.io'
const publicHost = 'https://my-demo.tunnelmole.net'
const key = 'test-upstream-kept-on-host'
const reqText = '写一段测试文案'
const answer = '电脑已收到请求'
function build(t: TestContext) {
  const invite = issueInvite()
  const upstream: string[] = []
  const server = buildPhone({
    invite,
    model: 'model-A',
    apiKey: key,
    upstream: 'https://upstream.example/v1',
    origins: [origin],
    expiresAt: Date.now() + 86400000,
    async fetcher(url, init) {
      upstream.push(String(url))
      if (String(url).startsWith('https://zh.wikipedia.org/'))
        return Response.json({
          query: { pages: [{ title: '西湖', extract: '西湖是杭州的自然景区。' }] },
        })
      if (!String(url).includes('upstream.example')) return Response.json([])
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key)
      return Response.json({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] })
    },
  })
  t.after(() => server.close())
  const raw: { path: string; request: string; response: string; headers: Record<string, string> }[] = []
  const network: Fetcher = async (url, init) => {
    const headers = { ...Object.fromEntries(new Headers(init?.headers).entries()), origin }
    const path = new URL(String(url)).pathname
    const request = String(init?.body)
    const res = await server.inject({ url: path, method: 'POST', headers, payload: request })
    assert.equal(res.headers['access-control-allow-origin'], origin)
    raw.push({ path, request, headers, response: res.body })
    return new Response(res.body, { status: res.statusCode })
  }
  return { invite, server, raw, network, upstream }
}
test('试用公网端口不提供明文接口，未配对连接不能消耗模型或搜索', async (t) => {
  const { server, upstream } = build(t)
  const opt = await server.inject({
    method: 'OPTIONS',
    url: '/v1/phone',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
  })
  assert.equal(opt.statusCode, 204)
  assert.equal(opt.headers['access-control-allow-origin'], origin)
  for (const path of ['pair', 'chat/completions', 'search', 'status', 'phone']) {
    const r = await server.inject({
      method: 'POST',
      url: '/v1/' + path,
      headers: { origin },
      payload: { query: 'hello' },
    })
    assert.ok([400, 401, 404].includes(r.statusCode))
    assert.ok(!r.body.includes('hello'))
  }
  assert.equal(upstream.length, 0)
})
test('配对、对话、搜索和状态查询通过加密的公网请求往返，隧道不接收明文', async (t) => {
  const { invite, network, raw, upstream } = build(t)
  const link = makeLink(publicHost, invite)
  const relay = await pairPhone(parsePair(link)!, network)
  assert.equal(relay.model, 'model-A')
  const result = await runAgent(fresh(), reqText, { relay, ledger: async () => null })
  assert.equal(result.turn.answer, answer)
  await relayCall({ relay }, 'search', { query: '西湖', deep: false, official: false })
  const status = await relayCall({ relay }, 'status', {})
  assert.deepEqual(status, { connection: { model: 'model-A', expiresAt: relay.expiresAt } })
  assert.equal(raw.length, 4)
  assert.equal(upstream.filter((u) => u.includes('upstream.example')).length, 1)
  for (const r of raw) {
    assert.equal(r.path, '/v1/phone')
    assert.equal(r.headers.authorization, undefined)
    for (const text of [reqText, answer, invite, relay.token, 'model-A', '西湖', key])
      assert.ok(!JSON.stringify(r).includes(text))
  }
})
test('重复投递同一请求不会重复扣费，另一个授权也不能读取已有答复', async (t) => {
  const { invite, network, raw, server, upstream } = build(t)
  const first = parsePair(makeLink(publicHost, invite))!
  const relay = await pairPhone(first, network)
  await runAgent(fresh(), reqText, { relay, ledger: async () => null })
  const r = raw.at(-1)!
  assert.equal(
    (await server.inject({ method: 'POST', url: r.path, headers: r.headers, payload: r.request }))
      .statusCode,
    409,
  )
  assert.equal(upstream.length, 1)
  await assert.rejects(pairPhone({ ...first, invite: issueInvite() }, network))
  await assert.rejects(pairPhone(first, async () => new Response(raw[0].response)))
  assert.ok(!JSON.stringify(relay).includes(invite))
})
test('短期凭证过期或撤销后不能再走已配对的链路', async (t) => {
  const { invite, network } = build(t)
  const relay = await pairPhone(parsePair(makeLink(publicHost, invite))!, network)
  await relayCall({ relay }, 'disconnect', {})
  await assert.rejects(relayCall({ relay }, 'status', {}), { status: 401 })
})

test('同一配对在一分钟内超过旧的 20 次模型、40 次检索及 120 次入口限制仍能正常使用', async (t) => {
  const { invite, network, upstream } = build(t)
  const relay = await pairPhone(parsePair(makeLink(publicHost, invite))!, network)
  for (let i = 0; i < 125; i++) {
    const r = await runAgent(fresh(), reqText, { relay, ledger: async () => null })
    assert.equal(r.turn.answer, answer, '第 ' + (i + 1) + ' 次对话')
    const report = await relayCall({ relay }, 'search', { query: '西湖', deep: false, official: false })
    assert.equal((report as any).report.evidence[0].title, '西湖')
  }
  assert.equal(upstream.filter((u) => u.includes('upstream.example')).length, 125)
  assert.equal(upstream.filter((u) => u.startsWith('https://api.mwmbl.org/')).length, 125)
  assert.ok(!('chats' in relay || 'searches' in relay))
  assert.deepEqual(await relayCall({ relay }, 'status', {}), {
    connection: { model: relay.model, expiresAt: relay.expiresAt },
  })
})
