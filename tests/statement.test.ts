import { wantsTransfers } from '../src/ledger/statement'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
import { zipSync, strToU8 } from 'fflate'
import { readChatFile } from '../src/core/chatFiles'
import { fresh, type Chat } from '../src/core/state'
import { commitResult, runAgent, type Session } from '../src/core/agent'
import { rememberInChat } from '../src/core/context'
import type { Entry } from '../src/ledger/ledger'

Object.defineProperty(globalThis, 'DOMParser', { value: DOMParser, configurable: true })
const header = [
  '交易时间',
  '交易类型',
  '交易对方',
  '商品',
  '收/支',
  '金额(元)',
  '支付方式',
  '当前状态',
  '交易单号',
]
const rows = [
  [
    '2025-11-10 12:30:47',
    '商户消费',
    '保密店名',
    '书籍',
    '支出',
    '480.00',
    '零钱',
    '支付成功',
    '420000000000000001',
  ],
  [
    '2025-12-02 12:01:00',
    '商户消费',
    '保密店名',
    '咖啡',
    '支出',
    '50.40',
    '零钱',
    '支付成功',
    '420000000000000002',
  ],
  [
    '2025-12-02 12:30:00',
    '退款',
    '保密店名',
    '退款-咖啡',
    '收入',
    '1.10',
    '零钱',
    '退款成功',
    '420000000000000003',
  ],
  [
    '2025-12-04 13:00:00',
    '转账',
    '本人',
    '普通转账',
    '支出',
    '98.76',
    '银行卡',
    '对方已收钱',
    '420000000000000004',
  ],
  [
    '2025-12-07 07:20:00',
    '转账',
    '保密姓名',
    '转账',
    '支出',
    '15.02',
    '零钱',
    '转账成功',
    '420000000000000005',
  ],
  [
    '2025-12-08 08:01:00',
    '零钱提现',
    '某某银行',
    '提现',
    '/',
    '70.80',
    '零钱',
    '已到账',
    '420000000000000006',
  ],
  [
    '2025-12-10 20:18:45',
    '转账',
    '自己',
    '转账',
    '支出',
    '666.20',
    '零钱',
    '交易失败',
    '420000000000000007',
  ],
  [
    '2025-12-11 11:00:00',
    '商户消费',
    '保密店名',
    '自己转给自己',
    '支出',
    '2.00',
    '零钱',
    '支付成功',
    '420000000000000008',
  ],
]
function csv(data = rows) {
  return new File([[header, ...data].map((r) => r.join(',')).join('\n')], '微信支付账单.csv')
}
function excel() {
  const serial = Date.UTC(2025, 11, 4, 13) / 86400000 + 25569
  const table = [header, ...rows]
    .map(
      (row, n) =>
        '<row>' +
        row
          .map((cell, i) =>
            n === 4 && i === 0
              ? '<c t="n"><v>' + serial + '</v></c>'
              : '<c t="inlineStr"><is><t>' + cell + '</t></is></c>',
          )
          .join('') +
        '</row>',
    )
    .join('')
  const encoded = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="urn:r"><sheets><sheet name="Sheet1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData>' + table + '</sheetData></worksheet>'),
  })
  return new File([new Uint8Array(encoded)], '微信收支.xlsx')
}
const follow = '想看12月份的开销，哪些是自己转给自己的？'
const now = new Date(2026, 3, 13, 12).getTime()
function fixture() {
  const v = fresh()
  Object.assign(v.settings, { useModel: true, endpoint: 'https://model.example/v1', model: 'demo' })
  const messages: string[] = []
  const previews: string[] = []
  const s: Session = {
    chat: 'first',
    now,
    ledgerState: async () => {
      throw Error('不能错用本机月簿')
    },
    confirmLedger: async (data) => {
      previews.push(data.text)
      return true
    },
    fetcher: async (url, init) => {
      assert.equal(url, 'https://model.example/v1/chat/completions')
      messages.push(String(init?.body))
      return Response.json({ choices: [{ message: { content: '已核对本次批准的资料。' } }] })
    },
  }
  return { v, s, messages, previews }
}
for (const file of [csv(), excel()])
  test(file.name + ' 的跨轮查账按文件年份计算，区分明确标注、疑似划转和归属不明', async () => {
    const { v, s, messages, previews } = fixture()
    const f = await readChatFile(file)
    const first = await runAgent(v, '这个可以吗？', { ...s, files: [f] })
    assert.equal(first.turn.files?.[0].name, file.name)
    assert.ok(first.ledgerTopic)
    assert.equal(previews.length, 1)
    const next = await runAgent(v, follow, { ...s, ledgerTopic: first.ledgerTopic, mode: 'deep' })
    assert.equal(next.turn.trace.method, 'model')
    assert.equal(previews.length, 2)
    const visible = previews[1]
    assert.match(visible, /2025-12/)
    assert.match(visible, /51\.30/)
    assert.match(visible, /标注本人.*98\.76/)
    assert.match(visible, /疑似.*70\.80/)
    assert.match(visible, /待核对.*15\.02/)
    assert.doesNotMatch(visible, /480\.00|666\.20|2026-12/)
    assert.doesNotMatch(messages.join(''), /保密姓名|保密店名|420000000000|某某银行/)
    assert.equal(JSON.parse(messages.at(-1)!).messages[1].content, visible)
    const chat: Chat = { at: now, id: 'first', turns: [] }
    for (const result of [first, next]) {
      commitResult(v, 'first', result)
      rememberInChat(chat, result.turn, false)
    }
    assert.equal(chat.turns.length, 0)
    assert.equal(v.chats.length, 0)
    const other = await runAgent(v, '刚才上传的文件里，有哪些自己转给自己？', {
      ...s,
      chat: 'other',
      ledgerTopic: first.ledgerTopic,
    })
    assert.match(other.turn.answer, /重新选择|重新上传/)
    assert.equal(previews.length, 2)
  })
test('长流水中位于普通文件节选以外的交易也参与汇总，取消时不出网', async () => {
  const { v, s, previews, messages } = fixture()
  const list = Array.from({ length: 480 }, (_, i) => [
    ...rows[1].slice(0, 5),
    '1.00',
    '零钱',
    '支付成功',
    'test-id-' + i,
  ])
  list[196] = rows[3]
  const file = await readChatFile(csv(list))
  assert.ok(file.text.length > 15000)
  const result = await runAgent(v, follow, {
    ...s,
    files: [file],
    confirmLedger: async (p) => {
      previews.push(p.text)
      return false
    },
  })
  assert.equal(result.cancelled, true)
  assert.equal(messages.length, 0)
  assert.match(previews[0], /479\.00/)
  assert.match(previews[0], /98\.76/)
})
test('多个年份相同月份不混算，不能把所有转账当作本人转账', async () => {
  const { v, s, messages } = fixture()
  const file = await readChatFile(csv([rows[3], ['2024-12-01 01:02:03', ...rows[4].slice(1)]]))
  const res = await runAgent(v, follow, { ...s, files: [file] })
  assert.match(res.turn.answer, /年份/)
  assert.equal(messages.length, 0)
})
test('直接问月簿内的本人转账，待核对交易不可自动算进消费', async () => {
  const { v, s, previews } = fixture()
  const record: Entry = {
    occurredAt: '2025-12-02 12:00:00',
    merchant: '匿名商户',
    category: '餐饮',
    amountFen: 4210,
    source: 'wechat',
    kind: 'expense',
    note: '保密',
    description: '',
    id: 'private',
    keys: [],
    origin: 'bill',
    pending: '',
  }
  const result = await runAgent(v, '查月簿2025年12月开销，哪些是自己转给自己的？', {
    ...s,
    ledgerState: async () => ({
      version: 1,
      rows: [record, { ...record, kind: 'transfer', pending: 'transfer', amountFen: 9400 }],
    }),
  })
  assert.equal(result.turn.trace.method, 'model')
  assert.match(previews[0], /42\.10/)
  assert.match(previews[0], /待核对.*94\.00/)
  assert.doesNotMatch(previews[0], /匿名商户|private|保密/)
})

test('普通“给自己”与明确的本人转账分开，记账仍然只生成草稿', async () => {
  for (const q of ['给自己写封信', '帮我给自己做一个计划', '自己给自己做件礼物', '发给自己一条短信'])
    assert.equal(wantsTransfers(q), false, q)
  for (const q of [follow, '我有哪些本人账户之间的划转', '看看自己给自己转的钱', '12 月哪些是同名转账'])
    assert.equal(wantsTransfers(q), true, q)
  const { v, s, messages } = fixture()
  const r = await runAgent(v, '记一笔转给自己 23 元', {
    ...s,
    ledgerState: async () => ({ version: 1, rows: [] }),
  })
  assert.equal(r.turn.task?.kind, 'ledger')
  assert.equal(messages.length, 0)
})
