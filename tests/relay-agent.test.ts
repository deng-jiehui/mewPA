import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runAgent, type Session, commitResult } from '../src/core/agent'
import { fresh } from '../src/core/state'
import { learn } from '../src/core/memory'

const endpoint = 'https://local-demo.trycloudflare.com/v1'
const token = 'mew_s1_' + 'x'.repeat(43)
const meter = { model: 'test-1', chats: 19, searches: 40, expiresAt: Date.now() + 60000 }
const relay = { endpoint, token, ...meter, since: Date.now() }
const ledger = async () => null
const fixture = () => {
  const requests: { url: string; body: any; authorization: string | null }[] = []
  const readings: number[] = []
  const session: Session = {
    ledger,
    relay: { ...relay, transport: (url, init) => session.fetcher!(url, init) },
    chat: 'A',
    modelKey: 'direct-secret',
    searchKey: 'search-secret',
    onMeter: (m) => readings.push(m.chats),
    async fetcher(url, init) {
      requests.push({
        url: String(url),
        body: JSON.parse(String(init?.body || '{}')),
        authorization: new Headers(init?.headers).get('Authorization'),
      })
      return Response.json(
        String(url).endsWith('/search')
          ? {
              meter,
              report: {
                at: Date.now(),
                queries: ['月球'],
                channels: [{ name: '百科', count: 1, ok: true }],
                warnings: [],
                evidence: [
                  {
                    title: '月球',
                    url: 'https://zh.wikipedia.org/wiki/Moon',
                    host: 'zh.wikipedia.org',
                    snippet: '月球是地球的一颗天然卫星。',
                    kind: 'summary',
                    engine: '百科',
                  },
                ],
              },
            }
          : {
              meter,
              choices: [
                { message: { content: '月球是地球的一颗天然卫星 [1]。' }, finish_reason: 'stop' },
              ],
            },
      )
    },
  }
  return { session, requests, readings }
}

test('配对后向电脑发消息，不能发送原服务密钥、原有聊天或长期记忆', async () => {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    model: 'old',
    endpoint: 'https://old.example/v1',
    allowRecallToModel: true,
  })
  learn(v, '我的名字是小满', Date.now() - 5000, 'manual')
  const { session, requests, readings } = fixture()
  const past = await runAgent(v, '请写一句旧问候', {
    ...session,
    relay: undefined,
    now: Date.now() - 4000,
  })
  commitResult(v, 'A', past)
  requests.length = 0
  const result = await runAgent(v, '帮忙写一句祝福', session)
  assert.equal(result.turn.trace.method, 'model')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, endpoint + '/chat/completions')
  assert.equal(requests[0].authorization, 'Bearer ' + token)
  assert.equal(requests[0].body.model, 'test-1')
  assert.doesNotMatch(JSON.stringify(requests), /小满|旧问候|direct-secret|search-secret/)
  assert.equal(readings.at(-1), 19)
  assert.doesNotMatch(JSON.stringify([v, result]), /trycloudflare|mew_s1_/)
  commitResult(v, 'A', result)
  requests.length = 0
  await runAgent(v, '请推荐两款甜点', { ...session, relay: undefined })
  assert.equal(requests[0].url, 'https://old.example/v1/chat/completions')
  assert.doesNotMatch(JSON.stringify(requests), /一句祝福|mew_s1_/)
})

test('配对后先让电脑检索再用同一会话核对引用，设备上的订阅和搜索凭据不随行', async () => {
  const v = fresh()
  Object.assign(v.settings, { search: 'tavily', newsFeeds: ['https://private.example/feed'] })
  const { session, requests } = fixture()
  const result = await runAgent(v, '月球', { ...session, mode: 'deep' })
  assert.equal(requests[0].url, endpoint + '/search')
  assert.deepEqual(requests[0].body, { query: '月球', deep: true, official: false })
  assert.equal(requests[1].url, endpoint + '/chat/completions')
  assert.equal(requests.length, 2)
  assert.ok(requests.every((r) => r.authorization === 'Bearer ' + token))
  assert.doesNotMatch(JSON.stringify(requests), /private\.example|search-secret|direct-secret/)
  assert.equal(result.turn.trace.method, 'grounded')
  assert.equal(result.turn.evidence[0].host, 'zh.wikipedia.org')
})

test('配对链接和令牌误粘贴到聊天时不会联网或留在历史', async () => {
  const v = fresh(),
    { session, requests } = fixture()
  for (const q of [
    'https://deng-jiehui.github.io/mewPA/#pair=local-demo.' + 'a'.repeat(43),
    token,
    'mew_i1_' + 'z'.repeat(43),
  ]) {
    const result = await runAgent(v, q, session)
    assert.equal(result.volatile, true)
    assert.equal(result.turn.localOnly, true)
    assert.equal(requests.length, 0)
  }
})

test('配对不改变本机模式、月簿和记忆写入的本地边界', async () => {
  const v = fresh(),
    { session, requests } = fixture()
  await runAgent(v, '我的账本', session)
  await runAgent(v, '记住，我住在杭州', session)
  await runAgent(v, '写一句祝福', { ...session, mode: 'local' })
  await runAgent(v, '我的住址是什么', { ...session, mode: 'web' })
  assert.equal(requests.length, 0)
})

test('授权失效或搜索用尽不会自动切到其他服务', async () => {
  const v = fresh(),
    calls: string[] = []
  for (const status of [401, 429]) {
    const result = await runAgent(v, '西湖公园', {
      ledger,
      mode: 'web',
      relay: {
        ...relay,
        transport: async (url) => {
          calls.push(String(url))
          return new Response('', { status })
        },
      },
    })
    assert.match(result.turn.answer, status === 401 ? /配对/ : /额度|频繁/)
  }
  assert.deepEqual(calls, [endpoint + '/search', endpoint + '/search'])
})
