import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { issueInvite } from '../server/access'
import { buildPhone } from '../server/phone'
import { pairPhone, relayCall } from '../src/core/relay'
import { removeDevice, rememberDevice, readDevice, reconnectDevice } from '../src/core/remember'
import type { Fetcher } from '../src/core/http'

const origin = 'https://deng-jiehui.github.io'
const address = 'https://phone-a.tunnelmole.net/v1'
async function fixture(t: TestContext, expiresAt: number | null = Date.now() + 3600000) {
  await removeDevice()
  const invite = issueInvite()
  let live = address
  let paid = 0
  const api = buildPhone({
    invite,
    apiKey: 'upstream-secret',
    origins: [origin],
    expiresAt,
    model: 'model',
    upstream: 'https://model.example/v1',
    vision: true,
    fetcher: async () => {
      paid++
      return Response.json({})
    },
  })
  t.after(async () => {
    await api.close()
    await removeDevice()
  })
  let count = 0
  const fetcher: Fetcher = async (url, init) => {
    count++
    if (String(url) !== live + '/phone') throw Error('network disconnected')
    const res = await api.inject({
      url: '/v1/phone',
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      payload: String(init?.body),
    })
    return new Response(res.body, { status: res.statusCode })
  }
  const session = await pairPhone({ endpoint: address, invite }, fetcher)
  const record = await rememberDevice(session, invite, origin)
  return {
    session,
    record,
    invite,
    fetcher,
    move: (uri: string) => {
      live = uri
    },
    paid: () => paid,
    count: () => count,
  }
}
test('应用重新打开只验证原会话，不拿配对码重新授权，不调用模型', async (t) => {
  const f = await fixture(t)
  const saved = await readDevice()
  assert.ok(saved)
  assert.ok(
    !JSON.stringify(saved).includes(f.invite) && !JSON.stringify(saved).includes(f.session.token),
  )
  assert.doesNotMatch(JSON.stringify(saved), /upstream-secret|tunnelmole\.net/)
  assert.equal(saved.key.extractable, false)
  const result = await reconnectDevice(saved, origin, f.fetcher)
  assert.equal(result.token, f.session.token)
  assert.equal(result.model, 'model')
  assert.equal(result.since, f.session.since)
  assert.equal(f.count(), 2)
  assert.equal(f.paid(), 0)
  assert.ok(await relayCall({ relay: f.session }, 'status', {}))
  await removeDevice(saved.id)
  assert.equal(await readDevice(), undefined)
})
test('断网不丢凭证，临时地址失效可在不重新配对的情况下更新，拒绝不受信任的地址', async (t) => {
  const f = await fixture(t)
  f.move('https://phone-b.tunnelmole.net/v1')
  await assert.rejects(reconnectDevice(f.record, origin, f.fetcher))
  assert.ok(await readDevice())
  const calls = f.count()
  await assert.rejects(
    reconnectDevice(f.record, origin, f.fetcher, undefined, 'https://other.example/v1'),
  )
  assert.equal(f.count(), calls)
  const session = await reconnectDevice(
    f.record,
    origin,
    f.fetcher,
    undefined,
    'https://phone-b.tunnelmole.net/v1',
  )
  assert.equal(session.token, f.session.token)
  assert.equal(
    (await reconnectDevice((await readDevice())!, origin, f.fetcher)).endpoint,
    session.endpoint,
  )
  assert.equal(f.paid(), 0)
})
test('在其他页面重新配对会撤销旧凭证，旧窗口不能清除后来保存的设备', async (t) => {
  const f = await fixture(t)
  const newSession = await pairPhone({ endpoint: address, invite: f.invite }, f.fetcher)
  const next = await rememberDevice(newSession, f.invite, origin)
  await assert.rejects(reconnectDevice(f.record, origin, f.fetcher), { status: 401 })
  await removeDevice(f.record.id)
  assert.equal((await readDevice())?.id, next.id)
  assert.equal((await reconnectDevice(next, origin, f.fetcher)).token, newSession.token)
})
test('本机授权不能跨来源恢复，过期后在本地停止重连', async (t) => {
  const f = await fixture(t)
  const n = f.count()
  await assert.rejects(reconnectDevice(f.record, 'https://another.example', f.fetcher))
  await assert.rejects(
    reconnectDevice(f.record, origin, f.fetcher, undefined, undefined, f.session.expiresAt!),
    { status: 410 },
  )
  assert.equal(f.count(), n)
})

test('非配对电脑返回的网关错误不会被当成用户撤销，避免误删可用连接', async (t) => {
  const f = await fixture(t)
  for (const status of [401, 410, 502]) {
    await assert.rejects(
      reconnectDevice(f.record, origin, async () => new Response(null, { status })),
      /隧道暂不可用/,
    )
  }
  assert.equal((await reconnectDevice(f.record, origin, f.fetcher)).token, f.session.token)
})

test('没有截止时间的配对可跨年恢复，不跳过设备撤销检查', async (t) => {
  const f = await fixture(t, null)
  assert.equal(f.session.expiresAt, null)
  const later = Date.now() + 400 * 86400000
  const restored = await reconnectDevice(f.record, origin, f.fetcher, undefined, undefined, later)
  assert.equal(restored.token, f.session.token)
  assert.equal(restored.expiresAt, null)
  await relayCall({ relay: restored }, 'disconnect', {})
  await assert.rejects(reconnectDevice(f.record, origin, f.fetcher, undefined, undefined, later))
  assert.equal(f.paid(), 0)
})
