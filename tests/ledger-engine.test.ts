import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import * as m from '../src/ledger/engine.ts'
import * as native from '../src/ledger/android-bridge.ts'
import { id, backup, restore, type Entry, type LedgerState } from '../src/ledger/ledger.ts'

const data = (extra: Partial<Entry> = {}): Entry => ({
  id: id(),
  origin: 'manual',
  source: 'wechat',
  description: '',
  note: '',
  category: '餐饮',
  pending: '',
  occurredAt: '2026-04-01 09:00:00',
  amountFen: 755,
  merchant: '本机测试餐饮',
  keys: [],
  kind: 'expense',
  ...extra,
})

test('浏览器不提供安卓权限，不能假装已连接', async () => {
  assert.equal(native.nativeLedger.available, false)
  await assert.rejects(() => native.nativeLedger.list(), /Android/)
})

test('读写仅针对当前本机身份，禁止从请求载荷指定另一身份', async () => {
  const engine = new m.LedgerEngine()
  const a = 'test-' + id(),
    b = 'test-' + id()
  const entry = data()
  const result = (await engine.handle(a, 'commit', { expected: 0, put: [entry] })) as LedgerState
  assert.equal(result.version, 1)
  const reopened = new m.LedgerEngine()
  assert.deepEqual(await reopened.handle(a, 'read', {}), result)
  assert.deepEqual(await reopened.handle(b, 'read', undefined), { version: 0, rows: [] })
  await assert.rejects(() => engine.handle(a, 'commit', { profileId: b, expected: 1, clear: true }))
  await assert.rejects(() => engine.handle(a, 'commit', { expected: 0, remove: [entry.id] }), /更新/)
  await assert.rejects(() => engine.handle(a, 'read', { profileId: b }))
  await assert.rejects(() => engine.handle(a, 'set', { data: entry }))
  await assert.rejects(() => engine.handle('', 'read', {}))
  assert.deepEqual(await engine.handle(a, 'read', {}), result)
  await engine.handle(b, 'commit', { expected: 0, put: [data()] })
  await engine.purge(a)
  assert.equal(((await engine.handle(a, 'read', {})) as LedgerState).rows.length, 0)
  assert.equal(((await engine.handle(b, 'read', {})) as LedgerState).rows.length, 1)
})

test('非法金额、重复、损坏的批次和伪造字段不得部分写入', async () => {
  const engine = new m.LedgerEngine(),
    user = id(),
    item = data()
  for (const payload of [
    { expected: 0, put: [item, data({ amountFen: 0 })] },
    { expected: 0, put: [item, item] },
    { expected: 0, put: [{ ...item, owner: 'other' }] },
    { expected: 0, put: 'text' },
    { expected: 0, remove: ['../bad'] },
    { expected: 0, clear: 'yes' },
    { expected: 0, put: [item], remove: [item.id] },
    { expected: 0, clear: true, put: [item] },
  ])
    await assert.rejects(() => engine.handle(user, 'commit', payload))
  assert.deepEqual(await engine.handle(user, 'read', {}), { version: 0, rows: [] })
})

test('旧月簿备份可恢复，替换仍需校验版本', async () => {
  const engine = new m.LedgerEngine(),
    user = id(),
    item = data()
  const text = JSON.stringify({ version: 'yuebu-1', entries: [item] })
  assert.deepEqual(restore(text), [item])
  await engine.handle(user, 'replace', { expected: 0, text })
  await assert.rejects(() => engine.handle(user, 'replace', { expected: 0, text: backup([data()]) }))
  const view = (await engine.handle(user, 'read', {})) as LedgerState
  assert.deepEqual(view.rows, [item])
})

test('本地自然语言按月份、渠道、分类查询，退款冲减，待核对不计入，写请求只提示确认', async () => {
  const engine = new m.LedgerEngine(),
    user = id(),
    now = new Date(2026, 3, 11)
  await engine.handle(user, 'commit', {
    expected: 0,
    put: [
      data(),
      data({ source: 'alipay', category: '交通', amountFen: 310 }),
      data({ kind: 'refund', amountFen: 100 }),
      data({ pending: 'duplicate' }),
      data({ kind: 'transfer' }),
      data({ occurredAt: '2026-03-20 01:02:03', amountFen: 981 }),
    ],
  })
  assert.match((await engine.answer(user, '本月花了多少钱？', now)) || '', /9\.65/)
  assert.match((await engine.answer(user, '上月微信支出', now)) || '', /9\.81/)
  assert.match((await engine.answer(user, '2026年4月餐饮支出多少', now)) || '', /6\.55/)
  assert.match((await engine.answer(user, '这个月支付宝交通花了多少', now)) || '', /3\.10/)
  assert.match((await engine.answer(user, '帮我记一笔午餐 20 元', now)) || '', /确认/)
  assert.equal(await engine.answer(user, '帮我写一份月度工作总结', now), null)
  assert.equal(await engine.answer(user, '支付宝小程序开发需要多少钱', now), null)
  assert.equal(((await engine.handle(user, 'read', {})) as LedgerState).rows.length, 6)
})

test('不同页面同时提交同一版本时，只能有一个生效', async () => {
  const a = new m.LedgerEngine(),
    b = new m.LedgerEngine(),
    user = id()
  const result = await Promise.allSettled(
    [a, b].map((e) => e.handle(user, 'commit', { expected: 0, put: [data()] })),
  )
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(((await a.handle(user, 'read', {})) as LedgerState).rows.length, 1)
})

test('普通日程和技术请求不被记账查询拦截，多渠道或日期跨度不凭空生成合计', async () => {
  const engine = new m.LedgerEngine(),
    user = id(),
    now = new Date(2026, 0, 8)
  for (const text of [
    '帮我记下明天开会',
    '帮我记录下午的提醒',
    '我想做一款记账软件',
    '帮我写一个自动记账插件',
    '我的待办有哪些',
    '写篇文章介绍费用支出管理',
  ]) {
    assert.equal(await engine.answer(user, text, now), null, text)
  }
  assert.equal(m.monthOf('上个月', now), '2025-12')
  assert.match((await engine.answer(user, '上个月和这个月分别支出多少', now)) || '', /一个月/)
  assert.match((await engine.answer(user, '微信和支付宝各花了多少', now)) || '', /渠道|分别/)
})
test('预填识别消费日期和金额，不从日期里误读金额', () => {
  const today = new Date(2026, 0, 1)
  const draft = m.initialDraft('帮我记一笔昨天用支付宝午餐28.50元', today)
  assert.equal(draft.day, '2025-12-31')
  assert.equal(draft.amount, '28.50')
  assert.equal(draft.source, 'alipay')
  assert.equal(draft.category, '餐饮')
  assert.equal(m.initialDraft('记一笔 2026-04-25 早餐', today).amount, '')
})

test('分类、渠道、具体日期和记账预填不会混入日期数字', async () => {
  const engine = new m.LedgerEngine(),
    user = id(),
    now = new Date(2026, 0, 15)
  await engine.handle(user, 'commit', {
    expected: 0,
    put: [
      data({ occurredAt: '2026-01-01 12:23:45', amountFen: 1200 }),
      data({
        occurredAt: '2026-01-31 13:24:32',
        source: 'alipay',
        category: '购物',
        amountFen: 800,
      }),
    ],
  })
  assert.match((await engine.answer(user, '这个月的钱花在哪儿了', now)) || '', /餐饮.*12\.00/)
  assert.match(
    (await engine.answer(user, '本月消费按渠道统计', now)) || '',
    /微信支付.*12\.00.*支付宝.*8\.00/,
  )
  assert.match((await engine.answer(user, '本月餐饮占比', now)) || '', /60(\.0)?%/)
  assert.match((await engine.answer(user, '2026 年 1 月 1 日支出多少', now)) || '', /12\.00/)
  assert.match((await engine.answer(user, '1月32日支出多少', now)) || '', /日期|有效/)
  assert.equal(await engine.answer(user, '2025 年全国财政支出情况', now), null)
  assert.equal(m.initialDraft('记一笔 午餐 25.80', now).amount, '25.80')
  assert.equal(m.initialDraft('记一笔 饮料 10元，甜点20元', now).amount, '')
  assert.equal(m.initialDraft('记账 2026-04-15 饮料 8.999元', now).amount, '')
})

test('只在明确有消费含义时预填，不把查询当付款指令', () => {
  for (const q of ['今天微信付款38元', '支付宝转账20给李姐', '晚餐花了¥45.50', '记账 29元'])
    assert.ok(m.isLedgerAction(q), q)
  for (const q of ['餐饮支出了多少', '微信付款有哪些？', '本月有几笔转账', '帮我记下周日上课'])
    assert.equal(m.isLedgerAction(q), false, q)
})
test('新备份带 mewPA 版本，兼容旧账本且不导入非账本资料', () => {
  const item = data()
  const source = JSON.parse(backup([item]))
  assert.equal(source.version, 'mewpa-ledger-1')
  assert.deepEqual(restore(JSON.stringify({ ...source, version: 'yuebu-1' })), [item])
  assert.throws(() => restore(JSON.stringify({ version: 'other', entries: [item] })))
})
test('校验提交不接收 null 列表、未知字段或伪造来源', async () => {
  const engine = new m.LedgerEngine(),
    profile = id(),
    entry = data()
  for (const bad of [
    { expected: 0, put: [entry], remove: null },
    { expected: 0, put: [{ ...entry, source: 'sms' }] },
    { expected: 0, put: [{ ...entry, profileId: 'someone' }] },
  ]) {
    await assert.rejects(() => engine.handle(profile, 'commit', bad))
  }
  assert.equal(((await engine.handle(profile, 'read', {})) as LedgerState).rows.length, 0)
})
