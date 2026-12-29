import assert from 'node:assert/strict'
import test from 'node:test'
import { hintEntry, paymentState } from '../src/ledger/paymentHints'
import { fromNotification, planBatch, summarize, type Entry } from '../src/ledger/ledger'
const status = { enabled: true, authorized: true, pending: 0, connected: true }
const hint = { id: 'd'.repeat(64), source: 'wechat' as const, occurredAt: '2026-12-29 10:21:02' }
const row: Entry = {
  id: 'entry-100',
  source: 'wechat',
  kind: 'expense',
  pending: '',
  origin: 'manual',
  occurredAt: '2026-12-29 10:21:00',
  amountFen: 1205,
  merchant: '青柠书店',
  description: '',
  category: '学习',
  note: '',
  keys: [],
}

test('能区分授权、监听断开、普通微信隐藏通知与明确付款待补充，不虚构金额', () => {
  assert.match(paymentState({ ...status, enabled: false }), /未开启/)
  assert.match(paymentState({ ...status, authorized: false }), /授权/)
  assert.match(paymentState({ ...status, connected: false }), /未连接|断开/)
  assert.match(paymentState({ ...status, wechatMasked: true }), /微信.*隐藏/)
  assert.match(paymentState({ ...status, hints: [hint], hintCount: 1 }), /1.*补记/)
  assert.match(paymentState(status), /监听中/)
})
test('金额缺失的付款提示只能由用户补充，补记后同一通知和补导账单不会重复计入', async () => {
  await assert.rejects(hintEntry({ ...row, amountFen: 0 }, hint, []))
  await assert.rejects(hintEntry({ ...row, source: 'alipay' }, hint, []))
  const recorded = await hintEntry(row, hint, [])
  assert.equal(recorded.origin, 'manual')
  assert.ok(!JSON.stringify(recorded).includes(hint.id))
  const later = await fromNotification({
    ...hint,
    amountFen: 1205,
    merchant: '青柠书店',
    kind: 'expense',
  })
  assert.equal(planBatch([recorded], [later]).add.length, 0)
  await assert.rejects(hintEntry(row, hint, [later]), /处理|入账|补记/)
  const official = { ...row, origin: 'bill' as const, id: 'from-bill', keys: ['b:' + '1'.repeat(64)] }
  const info = planBatch([recorded], [official])
  assert.equal(info.add[0]?.pending, 'duplicate')
  assert.equal(summarize([recorded, ...info.add], '2026-12').net, 1205)
})
test('聊天样式的支付提醒进入待核对，不直接计入净支出', async () => {
  const pending = await fromNotification({
    ...hint,
    amountFen: 1300,
    kind: 'unknown',
    merchant: '微信支付',
  })
  assert.equal(pending.pending, 'unknown')
  assert.equal(summarize([pending], '2026-12').net, 0)
})
