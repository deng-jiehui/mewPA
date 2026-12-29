import assert from 'node:assert/strict'
import test from 'node:test'
import { runAgent, commitResult, type Session } from '../src/core/agent'
import { fresh } from '../src/core/state'
import { rememberInChat } from '../src/core/context'
import type { Entry } from '../src/ledger/ledger'
import { learn } from '../src/core/memory'

const now = new Date(2026, 5, 18, 12).getTime()
const plan = { action: 'query', from: '2026-06-01', to: '2026-06-18', metric: 'net', group: 'total' }
const entry: Entry = {
  id: 'row-private',
  amountFen: 7130,
  merchant: '测试商户松墨',
  note: '内部备注',
  description: '内部描述',
  keys: ['订单编号专用'],
  occurredAt: '2026-06-11 12:00:00',
  source: 'wechat',
  category: '餐饮',
  kind: 'expense',
  pending: '',
  origin: 'manual',
}
function fixture(answer: unknown = plan) {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    model: 'test-model',
    endpoint: 'https://model.example/v1',
    allowRecallToModel: true,
  })
  learn(v, '我喜欢睡莲', now - 800, 'manual')
  const calls: string[] = []
  const previews: string[] = []
  const reads: string[] = []
  const rows: Entry[] = [
    entry,
    { ...entry, amountFen: 40, kind: 'refund' },
    { ...entry, pending: 'duplicate', amountFen: 41630 },
    { ...entry, kind: 'transfer', amountFen: 5000 },
    { ...entry, occurredAt: '2026-05-24 00:00:00', amountFen: 6258 },
  ]
  const session: Session = {
    now,
    mode: 'deep',
    chat: 'first',
    ledgerState: async () => {
      reads.push('read')
      return { version: 1, rows }
    },
    confirmLedger: async (review) => {
      assert.equal(calls.length, 1)
      assert.equal(review.model, 'test-model')
      assert.equal(review.host, 'model.example')
      previews.push(review.text)
      return true
    },
    fetcher: async (url, opt) => {
      assert.equal(url, 'https://model.example/v1/chat/completions')
      calls.push(String(opt?.body))
      const content = calls.length === 1 ? JSON.stringify(answer) : '本月净支出 70.90 元。'
      return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] })
    },
  }
  return { v, session, calls, reads, previews, rows }
}
const question = '我现在的月簿你能看到吗'
test('问月簿权限只由模型解释，深搜也不读取、不搜索、不列金额', async () => {
  const { v, session, calls, reads, previews } = fixture({
    action: 'reply',
    text: '你确认后，我才能看到选中的数据。',
  })
  const result = await runAgent(v, question, session)
  assert.equal(result.turn.trace.method, 'model')
  assert.equal(result.turn.answer, '你确认后，我才能看到选中的数据。')
  assert.equal(calls.length, 1)
  assert.deepEqual(reads, [])
  assert.deepEqual(previews, [])
  assert.deepEqual(result.turn.trace.queries, [])
  assert.ok(result.volatile)
  assert.doesNotMatch(calls[0], /睡莲|内部备注|松墨|71\.30/)
})
test('即使模型误判权限问题为查询，也不读取月簿', async () => {
  const { v, session, reads, previews } = fixture()
  const result = await runAgent(v, question, session)
  assert.deepEqual(reads, [])
  assert.deepEqual(previews, [])
  assert.doesNotMatch(result.turn.answer, /¥|净支出|71\.30|70\.90/)
})
test('发送的是一次确认的快照，身份、备注、待核对、转账、其他月份均不发送', async () => {
  const { v, session, previews, reads, calls, rows } = fixture()
  const confirm = session.confirmLedger!
  session.confirmLedger = async (data) => {
    assert.equal(calls.length, 1)
    rows[0] = { ...entry, amountFen: 98042 }
    return confirm(data)
  }
  const result = await runAgent(v, '这个月我花了多少钱？', session)
  assert.equal(calls.length, 2)
  assert.equal(reads.length, 1)
  assert.deepEqual(result.turn.trace.queries, [])
  assert.match(previews[0], /70\.90/)
  assert.doesNotMatch(calls[0], /70\.90|71\.30|睡莲/)
  const final = JSON.parse(calls[1])
  assert.equal(final.messages.length, 3)
  assert.equal(final.messages[1].content, previews[0])
  assert.doesNotMatch(
    calls.join(''),
    /睡莲|row-private|内部备注|内部描述|订单编号专用|松墨|980\.42|416\.30|62\.58|餐饮时/,
  )
  assert.equal(result.turn.answer, '本月净支出 70.90 元。')
  assert.equal(result.turn.trace.method, 'model')
  assert.ok(result.volatile && result.turn.localOnly)
  commitResult(v, 'first', result)
  assert.equal(v.chats.length, 0)
  const chat = { id: 'first', at: now, turns: [] }
  rememberInChat(chat, result.turn, true)
  assert.equal(chat.turns.length, 0)
})
test('不同意、无授权入口或中止时不发送第二次请求，不落库也不伪造答案', async () => {
  for (const reason of ['deny', 'missing', 'abort']) {
    const { v, session, calls, reads } = fixture()
    const controller = new AbortController()
    session.signal = controller.signal
    session.confirmLedger =
      reason === 'missing'
        ? undefined
        : async () => {
            if (reason === 'abort') controller.abort()
            return reason !== 'deny'
          }
    const invocation = runAgent(v, '分析我本月的支出', session)
    if (reason === 'abort') await assert.rejects(invocation, { name: 'AbortError' })
    else {
      const result = await invocation
      assert.ok(result.volatile)
      if (reason === 'deny') assert.equal(result.cancelled, true)
      assert.doesNotMatch(result.turn.answer, /70\.90/)
      if (reason === 'missing') assert.equal(reads.length, 0)
    }
    assert.ok(calls.length <= 1)
    assert.doesNotMatch(calls.join(''), /70\.90|71\.30/)
  }
})
test('拒绝越权写入、超范围、非法日期、未请求的明细和多余字段', async () => {
  for (const injected of [
    { ...plan, action: 'delete' },
    { ...plan, from: '2019-02-01' },
    { ...plan, to: '2026-02-31' },
    { ...plan, group: 'items' },
    { ...plan, notes: true },
    { ...plan, source: 'bogus' },
    { ...plan, category: '隐私' },
    { ...plan, merchant: '从未提到的商户' },
  ]) {
    const { v, session, calls, reads, previews } = fixture(injected)
    const r = await runAgent(v, '本月支出多少', session)
    assert.equal(calls.length, 1)
    assert.deepEqual(reads, [])
    assert.deepEqual(previews, [])
    assert.equal(r.turn.task, undefined)
    assert.ok(r.volatile)
    assert.doesNotMatch(r.turn.answer, /70\.90|delete|from|bogus|隐私/)
  }
})
test('只有明确的明细查询可以预览脱敏明细，用户取消后不再上传', async () => {
  const { v, session, calls, previews } = fixture({ ...plan, group: 'items', metric: 'expense' })
  session.confirmLedger = async (data) => {
    previews.push(data.text)
    return false
  }
  const result = await runAgent(v, '查看这个月的消费明细', session)
  assert.equal(result.cancelled, true)
  assert.equal(calls.length, 1)
  assert.match(previews[0], /71\.30/)
  assert.match(previews[0], /餐饮/)
  assert.doesNotMatch(previews[0], /松墨|内部备注|row-private|416\.30|62\.58|订单编号/)
})
test('未连接、不准联网和敏感消息都不查账，不走网页搜索或模拟回答', async () => {
  for (const text of [
    '查我的月簿',
    '不要联网，查本月支出',
    '我的银行卡 6228000000000000，查本月支出',
    '别上传账单，查本月支出',
  ]) {
    const { v, session, calls, reads } = fixture()
    if (text === '查我的月簿') v.settings.useModel = false
    const r = await runAgent(v, text, session)
    assert.equal(calls.length, 0, text)
    assert.equal(reads.length, 0, text)
    assert.ok(r.volatile)
    assert.doesNotMatch(r.turn.answer, /本机处理|本月净支出|71\.30/)
  }
})

test('权限问句即使提到明细、消费记录或支出，也不会产生读取或授权请求', async () => {
  for (const q of [
    '你可以看到我的消费记录吗？',
    '能不能访问月簿的支出明细？',
    '月簿的明细你现在有权限看吗',
    '你能看见我上个月的账单吗？',
  ]) {
    const { v, session, reads, previews } = fixture()
    await runAgent(v, q, session)
    assert.equal(reads.length, 0, q)
    assert.equal(previews.length, 0, q)
  }
})
test('确认期间更换模型或地址不能把快照交给新服务', async () => {
  for (const change of [{ model: 'substitute' }, { endpoint: 'https://other.example/v1' }]) {
    const { v, session, calls } = fixture()
    session.confirmLedger = async () => {
      Object.assign(v.settings, change)
      return true
    }
    const result = await runAgent(v, '最近的月簿支出', session)
    assert.equal(calls.length, 1)
    assert.ok(result.volatile)
    assert.doesNotMatch(calls[0], /70\.90/)
  }
})
test('同一会话的查账追问保留筛选，确认前不外发金额和商户名', async () => {
  const { v, session, calls, previews } = fixture({ ...plan, merchant: '松墨' })
  const result = await runAgent(v, '这个月松墨花了多少', session)
  assert.equal(previews.length, 1)
  assert.ok(result.ledgerTopic)
  assert.doesNotMatch(JSON.stringify(result.ledgerTopic.scope), /松墨|70\.90|71\.30/)
  const again = fixture({ ...plan, from: '2026-05-01', to: '2026-05-31' })
  const next = await runAgent(v, '那上个月呢？', { ...again.session, ledgerTopic: result.ledgerTopic })
  assert.equal(again.calls.length, 2)
  assert.equal(again.previews.length, 1)
  assert.match(again.previews[0], /62\.58/)
  assert.doesNotMatch(again.calls[0], /70\.90|松墨|62\.58/)
  assert.equal(JSON.parse(again.calls[1]).messages[1].content, again.previews[0])
  assert.doesNotMatch(again.calls[1], /70\.90/)
  assert.ok(next.volatile)
  assert.equal(calls.length, 2)
})
test('拒绝外发或要求不查账时，连解析问题也不提交', async () => {
  for (const q of [
    '不要查我的月簿',
    '不要把账目发给模型',
    '账单不许上传',
    '不要外发我的月簿数据',
    '不要访问月簿',
    '不想让你读账单',
  ]) {
    const { v, session, calls, reads } = fixture()
    await runAgent(v, q, session)
    assert.deepEqual(calls, [], q)
    assert.deepEqual(reads, [], q)
  }
})
test('回答失败不会调本机模板，也不会自动重发或转向公开搜索', async () => {
  const { v, session, calls } = fixture()
  const fetcher = session.fetcher!
  session.fetcher = async (url, opt) => {
    if (calls.length === 0) return fetcher(url, opt)
    calls.push(String(opt?.body))
    return new Response('', { status: 502 })
  }
  const result = await runAgent(v, '本月总支出', session)
  assert.equal(calls.length, 2)
  assert.ok(result.volatile)
  assert.deepEqual(result.turn.trace.queries, [])
  assert.doesNotMatch(result.turn.answer, /¥|70\.90|本机处理|净支出/)
})

test('询问权限可直接得到简短的模型原话，不需要加载任何财务数据', async () => {
  const { v, session, reads, previews } = fixture()
  const text = '你确认分享后，我才能看到对应的数据。'
  session.fetcher = async () => Response.json({ choices: [{ message: { content: text } }] })
  const r = await runAgent(v, question, session)
  assert.equal(r.turn.answer, text)
  assert.equal(r.turn.trace.method, 'model')
  assert.deepEqual(reads, [])
  assert.deepEqual(previews, [])
})
test('普通聊天没有模型时不走本机寒暄和时间模板', async () => {
  for (const q of ['你好', '现在几点了？', '帮我写一个计划']) {
    const r = await runAgent(fresh(), q, {})
    assert.equal(r.turn.answer, '模型未连接')
    assert.equal(r.turn.action, 'settings')
    assert.ok(r.volatile)
  }
})
test('追问另一个月份保留商户筛选，只能在新确认快照里带出', async () => {
  const first = fixture({ ...plan, merchant: '松墨' })
  const answer = await runAgent(first.v, '本月松墨花了多少', first.session)
  const follow = fixture({ ...plan, from: '2026-05-01', to: '2026-05-31' })
  follow.rows.push({ ...entry, merchant: '另一家', amountFen: 98010, occurredAt: '2026-05-15 12:43:01' })
  follow.session.confirmLedger = async (data) => {
    follow.previews.push(data.text)
    return false
  }
  await runAgent(follow.v, '那上个月呢？', { ...follow.session, ledgerTopic: answer.ledgerTopic })
  assert.equal(follow.calls.length, 1)
  assert.doesNotMatch(follow.calls[0], /松墨|980\.10|62\.58/)
  assert.match(follow.previews[0], /松墨/)
  assert.match(follow.previews[0], /62\.58/)
  assert.doesNotMatch(follow.previews[0], /980\.10|另一家/)
})
test('普通问答不会读取账目或请求授权', async () => {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    model: 'direct',
    endpoint: 'https://model.example/v1',
    autoWeb: false,
  })
  for (const q of ['你好', '更正展板预算，单价改为 75 元', '帮我设计一个记账插件', '今天几点了']) {
    let requests = 0
    const result = await runAgent(v, q, {
      ledgerState: async () => {
        throw Error('不应读取')
      },
      confirmLedger: async () => {
        throw Error('不该出现授权')
      },
      fetcher: async () => {
        requests++
        return Response.json({ choices: [{ message: { content: '模型响应' } }] })
      },
    })
    assert.equal(result.turn.answer, '模型响应', q)
    assert.equal(requests, 1)
  }
})
