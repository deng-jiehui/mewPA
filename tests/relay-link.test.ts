import { test } from 'node:test'
import assert from 'node:assert/strict'
import { channelKey, openFrame, seal } from '../src/core/phoneWire'
import {
  makeLink,
  parsePair,
  consumePair,
  pairPhone,
  readRelayReport,
  relayCall,
} from '../src/core/relay'

const prefix = 'https://deng-jiehui.github.io/mewPA/'
const code = 'mew_i1_' + 'a'.repeat(43)
const endpoint = 'https://sky-test.trycloudflare.com/v1'
const hash = '#connect=sky-test.trycloudflare.com.' + code
const token = 'mew_s1_' + 'b'.repeat(43)
const connection = { expiresAt: Date.now() + 86400000, model: 'test' }
test('二维码只把配对凭证放在网址片段中，解析后立即移除，不携带网关地址和密钥', () => {
  const link = makeLink('https://sky-test.trycloudflare.com', code)
  assert.equal(link, prefix + hash)
  const clean: string[] = []
  assert.deepEqual(
    consumePair(new URL(link), (s) => clean.push(s)),
    { endpoint, invite: code },
  )
  assert.deepEqual(clean, ['/mewPA/'])
  assert.deepEqual(parsePair(link), { endpoint, invite: code })
  assert.deepEqual(parsePair(link.replace('#connect=', '#pair=')), { endpoint, invite: code })
  assert.equal(new URL(link).search, '')
})
test('普通页签保持原样，伪造地址与空凭证不得发起配对', () => {
  for (const bad of [
    'https://evil.example/' + hash,
    prefix + '?key=1' + hash,
    prefix + hash.replace('sky-test.', 'bad.example/'),
    prefix + hash.replace('com.', 'com.evil.'),
    prefix + hash.replace('sky-test', 'user@evil.example'),
    prefix + hash.replace('sky-test', '127.0.0.1'),
    prefix + hash.slice(0, -1),
    prefix + hash.replace('mew_i1_', 'mew_s1_'),
    prefix + hash + '?next=other',
  ])
    assert.equal(parsePair(bad), undefined)
  assert.equal(
    consumePair(new URL(prefix + '#ledger'), () => assert.fail()),
    undefined,
  )
  const clean: string[] = []
  assert.equal(
    consumePair(new URL(prefix + '#pair=missing'), (s) => clean.push(s)),
    undefined,
  )
  assert.deepEqual(clean, ['/mewPA/'])
})
test('配对只发送凭证，后续请求只持短期访问令牌', async () => {
  const invitation = parsePair(prefix + hash)!
  const calls: { url: string; init: RequestInit; message: unknown }[] = []
  const key = await channelKey(code)
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const { id, content } = await openFrame(key, 'phone', JSON.parse(String(init?.body)))
    calls.push({ url: String(url), init: init!, message: content })
    return Response.json({
      frame: await seal(key, 'computer', id, { status: 200, body: { token, connection } }),
    })
  }
  const relay = await pairPhone(invitation, f)
  assert.equal(calls[0].url, endpoint + '/phone')
  assert.deepEqual(calls[0].message, { operation: 'pair', authorization: '', payload: { invite: code } })
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].init.credentials, 'omit')
  assert.equal(relay.token, token)
  assert.ok(!JSON.stringify(relay).includes(code))
  await relayCall({ relay, fetcher: f }, 'status', {})
  assert.equal(calls[1].url, endpoint + '/phone')
  assert.deepEqual(calls[1].message, {
    operation: 'status',
    authorization: 'Bearer ' + token,
    payload: {},
  })
  assert.ok(!JSON.stringify(calls[1]).includes(code))
  await assert.rejects(pairPhone({ endpoint: 'https://other.example/v1', invite: code }, f))
  assert.equal(calls.length, 2)
})
test('不采纳伪造搜索域名、非网页地址或私网链接', () => {
  const report = {
    at: Date.now(),
    queries: ['西湖'],
    channels: [],
    warnings: [],
    evidence: [
      {
        title: '西湖',
        host: 'www.example.org',
        url: 'https://www.example.org/lake',
        snippet: '杭州西湖景区介绍',
        engine: '公开搜索',
        kind: 'excerpt',
      },
    ],
  }
  assert.equal(readRelayReport({ report }).evidence.length, 1)
  for (const u of [
    'https://fake.example/',
    'javascript:alert(1)',
    'http://127.0.0.1',
    'data:text/html,test',
  ]) {
    const copy = structuredClone(report)
    copy.evidence[0].url = u
    assert.throws(() => readRelayReport({ report: copy }))
  }
})
