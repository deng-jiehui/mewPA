import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import { LedgerEngine } from '../src/ledger/engine'
import { type Entry, type LedgerState } from '../src/ledger/ledger'
import { planLedger, writeLedger } from '../src/actions/ledger'
import { commitResult, runAgent } from '../src/core/agent'
import { fresh } from '../src/core/state'

const now = new Date(2026, 11, 29, 17, 14)
const row: Entry = {
  id: 'daily-001',
  amountFen: 1800,
  source: 'wechat',
  kind: 'expense',
  occurredAt: '2026-12-28 13:10:00',
  origin: 'manual',
  merchant: '咖啡',
  category: '餐饮',
  description: '',
  note: '少糖',
  pending: '',
  keys: [],
}
const original: LedgerState = {
  version: 4,
  rows: [
    row,
    { ...row, id: 'daily-002', merchant: '地铁', source: 'alipay', category: '交通', amountFen: 500 },
  ],
}
test('聊天新增只产生草稿，需点击后才写入。再次确认不能重复记账', async () => {
  const engine = new LedgerEngine(),
    profile = 'ledger-test-1'
  const read = async () => (await engine.handle(profile, 'read', {})) as LedgerState
  const plan = planLedger('帮我记一笔昨天支付宝早餐 13.6 元', now, await read())!
  assert.equal(plan.op, 'add')
  assert.equal((await read()).rows.length, 0)
  const patch = writeLedger(plan, 0)
  assert.equal(patch.expected, 0)
  assert.equal(patch.put![0].merchant, '早餐')
  assert.equal(patch.put![0].amountFen, 1360)
  assert.equal(patch.put![0].category, '餐饮')
  assert.equal(patch.put![0].source, 'alipay')
  assert.match(patch.put![0].occurredAt, /2026-12-28/)
  await engine.handle(profile, 'commit', patch)
  assert.equal((await read()).rows.length, 1)
  await assert.rejects(engine.handle(profile, 'commit', patch), /更新/)
})
test('编辑、删除只匹配目标记录，保留未修改字段，日期和金额都能缩小候选', () => {
  const edit = planLedger('把昨天微信那笔咖啡改成 21.50 元', now, original)!
  assert.equal(edit.op, 'update')
  assert.equal(edit.rows.length, 1)
  const change = writeLedger(edit, 0)
  assert.deepEqual(change.put?.[0], { ...row, amountFen: 2150 })
  assert.equal(row.amountFen, 1800)
  const category = planLedger('把昨天的咖啡分类改为生活', now, original)!
  assert.equal(writeLedger(category, 0).put?.[0].category, '生活')
  const remove = planLedger('删除昨天支付宝的 5 元地铁', now, original)!
  assert.deepEqual(writeLedger(remove, 0), { expected: 4, remove: ['daily-002'] })
  assert.throws(() => writeLedger(remove, 2))
  const list = planLedger('查看昨天的消费明细', now, original)!
  assert.equal(list.rows.length, 2)
  assert.equal(list.op, 'list')
  assert.throws(() => writeLedger(list, 0))
})
test('不能根据模糊条件、否定表达或批量要求删除账目，修改目标不存在时保留空列表', () => {
  const multi = planLedger('删除昨天的消费记录', now, original)!
  assert.equal(multi.rows.length, 2)
  assert.throws(() => writeLedger(multi))
  assert.equal(planLedger('删除昨天的奶茶', now, original)?.rows.length, 0)
  for (const text of [
    '删除全部账单',
    '不要删除这笔消费',
    '一键清空账本',
    '删除 2月30日 的午饭记录',
    '修改刚才那笔消费',
  ]) {
    const p = planLedger(text, now, original)
    if (p) assert.throws(() => writeLedger(p, 0), text)
  }
})
test('聊天操作本机直达，生成的草稿和商户不进长期历史及模型', async () => {
  const v = fresh()
  Object.assign(v.settings, { useModel: true, endpoint: 'https://model.example/v1', model: 'test' })
  const calls: string[] = []
  for (const text of [
    '记一笔咖啡18元',
    '删除昨天那笔咖啡',
    '把昨天咖啡改成19元',
    '查看昨天的消费明细',
  ]) {
    const result = await runAgent(v, text, {
      ledger: async () => null,
      ledgerState: async () => original,
      now: now.getTime(),
      mode: 'web',
      fetcher: async (url) => {
        calls.push(String(url))
        return Response.json({})
      },
    })
    assert.equal(result.turn.task?.kind, 'ledger', text)
    assert.ok(result.volatile)
    commitResult(v, 'demo', result)
  }
  assert.equal(calls.length, 0)
  assert.equal(v.chats.length, 0)
})

test('清理口语中的渠道和助词，支持中文金额，拒绝把取消误认为新增', () => {
  for (const [text, merchant, cents] of [
    ['帮我记一笔午饭二十三块五', '午饭', 2350],
    ['给我记一笔前天的奶茶18块', '奶茶', 1800],
    ['今天我用微信支付了12块奶茶', '奶茶', 1200],
    ['微信午餐23元', '午餐', 2300],
    ['帮我记一下昨天用支付宝买了咖啡，花了18元', '咖啡', 1800],
    ['记一笔地铁三元五角', '地铁', 350],
    ['记账打车一百零二元五角六分', '打车', 10256],
    ['记一笔买书42.50元', '买书', 4250],
    ['记一笔咖啡18.05元', '咖啡', 1805],
    ['记一笔茶水23元一杯', '茶水一杯', 2300],
  ] as const) {
    const p = planLedger(text, now, original)
    assert.equal(p?.op, 'add', text)
    assert.equal(p.rows[0].merchant, merchant, text)
    assert.equal(p.rows[0].amountFen, cents, text)
  }
  assert.notEqual(planLedger('取消刚才的记账', now, original)?.op, 'add')
  assert.equal(planLedger('帮我看下昨天的消费明细', now, original)?.rows.length, 2)
  assert.equal(planLedger('帮我把月簿里昨天那笔咖啡删掉', now, original)?.rows[0].id, row.id)
  const sample = { ...original, rows: [{ ...row, amountFen: 1850 }] }
  assert.equal(planLedger('把昨天微信那笔咖啡18.5元改成21.50元', now, sample)?.rows[0].id, row.id)
})
test('本轮刚记的是补录时，刚才只定位刚确认的那笔，不能误选交易日较新的记录', () => {
  const state = {
    ...original,
    rows: [row, { ...row, id: 'priorDay', occurredAt: '2026-11-20 08:00:00' }],
  }
  assert.equal(planLedger('删除刚才那笔', now, state, 'priorDay')?.rows[0].id, 'priorDay')
  assert.equal(planLedger('删除刚才那笔', now, state, 'missingId')?.rows.length, 0)
  assert.equal(planLedger('删除刚才那笔', now, state)?.rows[0].id, row.id)
})
