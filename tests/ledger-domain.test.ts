import test from 'node:test'
import assert from 'node:assert/strict'
import * as ledger from '../src/ledger/ledger.ts'

const entry = (changes: Partial<ledger.Entry> = {}): ledger.Entry => ({
  id: crypto.randomUUID(),
  source: 'wechat',
  origin: 'manual',
  kind: 'expense',
  occurredAt: '2026-07-01 10:30:00',
  amountFen: 1520,
  merchant: '南山面馆',
  description: '',
  category: '餐饮',
  note: '',
  keys: [],
  pending: '',
  ...changes,
})

test('金额精确到分，拒绝三位小数、科学计数、零和超限值', () => {
  assert.equal(ledger.toFen('￥1,200.05'), 120005)
  assert.equal(ledger.toFen('0.1'), 10)
  assert.equal(ledger.toFen('0.29'), 29)
  for (const v of ['0', '-2', '1e4', '0.999', '3 2', '1,23', 'Infinity', '10000000000']) {
    assert.throws(() => ledger.toFen(v), v)
  }
})

test('使用本地账单日历，不跨时区平移，拒绝无效日期', () => {
  assert.equal(ledger.localStamp('2024/2/29 1:05'), '2024-02-29 01:05:00')
  assert.equal(ledger.localStamp('2026-01-01T00:01'), '2026-01-01 00:01:00')
  for (const v of ['2025-02-29', '2026-04-31', '2026-07-01 24:00:00']) {
    assert.throws(() => ledger.localStamp(v))
  }
})

test('当月净支出只扣当月退款，未核对、收入和内部转移排除', () => {
  const rows = [
    entry(),
    entry({ kind: 'refund', amountFen: 520 }),
    entry({ kind: 'transfer' }),
    entry({ kind: 'income' }),
    entry({ pending: 'duplicate' }),
    entry({ pending: 'unknown' }),
    entry({ occurredAt: '2026-06-30 23:59:50' }),
    entry({ kind: 'ignored' }),
  ]
  const report = ledger.summarize(rows, '2026-07')
  assert.equal(report.gross, 1520)
  assert.equal(report.refunds, 520)
  assert.equal(report.net, 1000)
  assert.equal(report.pending, 2)
  assert.equal(report.count, 1)
  assert.deepEqual(report.categories, [{ category: '餐饮', amount: 1520 }])
  assert.equal(ledger.summarize(rows, '2026-06').gross, 1520)
  assert.equal(ledger.summarize([entry({ kind: 'refund' })], '2026-07').net, -1520)
})

test('同一交易重复拉取只计一次，独立交易即使同额同秒也保留', () => {
  const bill = entry({ origin: 'bill', keys: ['b:a'] })
  const other = entry({ origin: 'bill', keys: ['b:b'] })
  const plan = ledger.planBatch([], [bill, bill, other])
  assert.equal(plan.add.length, 2)
  assert.equal(plan.duplicates, 1)
  assert.equal(plan.add.filter((x) => x.pending).length, 0)
  assert.equal(ledger.planBatch(plan.add, [other, bill]).add.length, 0)
})

test('通知和明细同渠道同额且前后五分钟会进入核对，不自动双计', () => {
  const pre = entry({ origin: 'notification', keys: ['n:a'], note: '手工更正' })
  const bill = entry({ origin: 'bill', keys: ['b:a'], occurredAt: '2026-07-01 10:35:00' })
  const plan = ledger.planBatch([pre], [bill])
  assert.equal(plan.add[0].pending, 'duplicate')
  assert.deepEqual(plan.add[0].candidates, [pre.id])
  const rows = [pre, ...plan.add]
  assert.equal(ledger.summarize(rows, '2026-07').net, 1520)
  const merged = ledger.mergeDuplicate(rows, bill.id, pre.id)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].note, '手工更正')
  assert.equal(ledger.planBatch(merged, [pre, bill]).duplicates, 2)
  assert.equal(ledger.planBatch([pre], [{ ...bill, source: 'alipay' }]).add[0].pending, '')
  assert.equal(ledger.planBatch([pre], [{ ...bill, kind: 'refund' }]).add[0].pending, '')
  assert.equal(
    ledger.planBatch([pre], [{ ...bill, occurredAt: '2026-07-01 10:35:01' }]).add[0].pending,
    '',
  )
})

test('安卓通知按通知唯一键去重，未知、转账需确认，不保存原通知键', async () => {
  const payload = {
    id: 'wx1234567890',
    source: 'wechat',
    occurredAt: '2026-07-01 10:30:00',
    merchant: '兰州拉面',
    amountFen: 2050,
    kind: 'expense',
  }
  const [a, b, t, u] = await Promise.all(
    [
      payload,
      payload,
      { ...payload, id: 't', kind: 'transfer' },
      { ...payload, id: 'u', kind: 'unknown' },
    ].map(ledger.fromNotification),
  )
  assert.equal(a.category, '餐饮')
  assert.ok(!JSON.stringify(a).includes(payload.id))
  assert.equal(ledger.planBatch([a], [b]).duplicates, 1)
  assert.equal(t.pending, 'transfer')
  assert.equal(u.pending, 'unknown')
  await assert.rejects(() => ledger.fromNotification({ ...payload, amountFen: 0 }))
  await assert.rejects(() => ledger.fromNotification({ ...payload, source: 'other' }))
})

test('备份保留条目，排除原始通知，拒绝非法值与重复 ID', () => {
  const rec = entry({ note: '=1+1' })
  const raw = ledger.backup([rec])
  assert.deepEqual(ledger.restore(raw), [rec])
  assert.throws(() => ledger.restore(ledger.backup([rec, rec])))
  assert.throws(() => ledger.restore(ledger.backup([{ ...rec, amountFen: 1.23 }])))
  assert.throws(() => ledger.restore('{"entries":[]}'))
  assert.match(ledger.csvExport([rec]), /"'=1\+1"/)
})

test('备份拒绝伪造的枚举值和可能污染同一订单的重复键', async () => {
  assert.throws(() =>
    ledger.restore(
      JSON.stringify({ version: 'yuebu-1', entries: [{ ...entry(), source: ['wechat'] }] }),
    ),
  )
  const key = await ledger.fingerprint('b', ['wx-demo'])
  assert.throws(() => ledger.restore(ledger.backup([entry({ keys: [key] }), entry({ keys: [key] })])))
})

test('已有订单金额或退款标记改变时不覆盖原记录，提示对照平台', () => {
  const original = entry({ origin: 'bill', keys: ['b:key'] })
  const updates: ledger.Entry[] = [
    { ...original, amountFen: 2100 },
    { ...original, pending: 'status' },
  ]
  const plan = ledger.planBatch([original], updates)
  assert.equal(plan.duplicates, 2)
  assert.equal(plan.add.length, 0)
  assert.equal(plan.changed, 2)
  assert.equal(original.amountFen, 1520)
})

test('修改后不再一致的候选记录不能合并，即使旧候选标识仍然存在', () => {
  const a = entry({ origin: 'notification', keys: ['n:abc'] })
  const b = entry({ origin: 'bill', keys: ['b:abc'] })
  const dup = ledger.planBatch([a], [b]).add[0]
  assert.throws(() => ledger.mergeDuplicate([{ ...a, kind: 'refund' }, dup], dup.id, a.id))
  assert.throws(() =>
    ledger.mergeDuplicate([{ ...a, occurredAt: '2026-05-01 00:00:00' }, dup], dup.id, a.id),
  )
})
