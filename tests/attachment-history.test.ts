import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { openVault } from '../src/core/vault'
import { runAgent, type Session } from '../src/core/agent'
import { readChatFile } from '../src/core/chatFiles'
import { pack } from '../src/core/portable'
import { historyFor } from '../src/core/context'

const csv = [
  '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,备注',
  '2024-12-06 12:00:00,商户消费,白露餐厅,午餐,支出,19.10,零钱,支付成功,wx-234,秋日纸鸢',
].join('\n')
async function setup() {
  const name = crypto.randomUUID()
  const db = await openVault(name)
  const v = await db.change((v) =>
    Object.assign(v.settings, { useModel: true, endpoint: 'https://example.com/v1', model: 'demo' }),
  )
  const requests: string[] = []
  const session: Session = {
    chat: 'winter',
    confirmLedger: async () => 'full' as const,
    fetcher: async (_, init) => {
      requests.push(String(init?.body))
      return Response.json({ choices: [{ message: { content: '本地测试答复' } }] })
    },
  }
  const file = await readChatFile(new File([csv], '冬季.csv'))
  const first = await runAgent(v, '汇总12月支出', { ...session, files: [file] })
  assert.ok(first.attachment)
  return { db, name, v, session, first, requests, file }
}
test('文件单独保存，关闭数据库再开能定位整表，跨对话和记忆导出取不到，删除后原文也清除', async () => {
  const { db, name, session, first, requests } = await setup()
  await db.change(() => {}, { turn: first.turn, context: first.attachment! })
  db.close()
  const next = await openVault(name)
  const v = await next.load()
  const chat = v.chats[0]
  assert.equal(chat?.id, 'winter')
  assert.equal(chat.turns.length, 1)
  assert.equal(chat.turns[0].localOnly, true)
  assert.doesNotMatch(JSON.stringify(v), /秋日纸鸢|白露餐厅/)
  assert.doesNotMatch(pack(v), /冬季|秋日纸鸢|支出/)
  assert.deepEqual(historyFor(chat, first.attachment!.audience), [])
  const ids = chat.attachmentIds!
  assert.equal(ids.length, 1)
  assert.equal(chat.activeAttachment, ids[0])
  const saved = await next.attachments(chat.id, ids)
  assert.equal(saved.length, 1)
  assert.deepEqual(await next.attachments('other', ids), [])
  const follow = await runAgent(v, '每个类型都告诉我', {
    ...session,
    attachment: saved[0],
    confirmLedger: undefined,
  })
  assert.match(requests.at(-1)!, /秋日纸鸢/)
  assert.equal(follow.attachment?.id, ids[0])
  await next.change(() => {}, { turn: follow.turn, context: follow.attachment! })
  assert.equal((await next.load()).chats[0].attachmentIds!.length, 1)
  await next.change((v) => {
    v.chats = []
  })
  assert.deepEqual(await next.attachments(chat.id, ids), [])
  next.close()
})
test('多份附件独立，按文件名、顺序或账单切回早期资料，不因中途换话题失效', async () => {
  const { db, session, first, requests, v } = await setup()
  const book = first.attachment!
  const other = await runAgent(v, '概括', {
    ...session,
    files: [await readChatFile(new File(['海棠计划原文'], '海棠.txt'))],
  })
  const third = await runAgent(v, '介绍', {
    ...session,
    files: [await readChatFile(new File(['山川计划原文'], '山川.txt'))],
  })
  const library = [book, other.attachment!, third.attachment!]
  const active = { ...session, attachment: third.attachment, library }
  for (const q of ['回到刚才的账单，店名呢？', '第一份文件的备注', '冬季.csv 交易类型是什么？']) {
    const r = await runAgent(v, q, active)
    assert.equal(r.attachment?.id, book.id)
    assert.match(requests.at(-1)!, /白露餐厅/)
    assert.doesNotMatch(requests.at(-1)!, /海棠计划原文|山川计划原文/)
  }
  await runAgent(v, '海棠.txt 内容是什么？', active)
  assert.match(requests.at(-1)!, /海棠计划原文/)
  assert.doesNotMatch(requests.at(-1)!, /白露餐厅|山川计划原文/)
  db.close()
})
test('临时对话、关闭历史、撤回的请求和写入失败都不会遗留文件', async () => {
  const { db, first } = await setup()
  const context = first.attachment!
  const turn = first.turn
  for (const invalid of [
    { ...turn, temporary: true },
    { ...turn, interrupted: 'failed' as const },
  ]) {
    await assert.rejects(db.change(() => {}, { turn: invalid, context }))
  }
  await assert.rejects(
    db.change(
      () => {
        throw Error('失败')
      },
      { turn, context },
    ),
  )
  await db.change((v) => {
    v.settings.history = false
  })
  await assert.rejects(db.change(() => {}, { turn, context }))
  assert.deepEqual(await db.attachments('winter', [context.id]), [])
  assert.equal((await db.load()).chats.length, 0)
  db.close()
})
test('收到部分回复后主动停止仍能恢复原件，重新授权仅汇总后不再带出整表', async () => {
  const { db, v, requests, session, first } = await setup()
  const context = first.attachment!
  await db.change(() => {}, { turn: { ...first.turn, interrupted: 'stopped' }, context })
  const again = await runAgent(v, '改为仅汇总', {
    ...session,
    attachment: context,
    confirmLedger: async () => true,
  })
  assert.equal(again.attachment?.id, context.id)
  await db.change(() => {}, { turn: again.turn, context: again.attachment! })
  const [restored] = await db.attachments('winter', [context.id])
  const q = await runAgent(v, '备注是什么？', { ...session, attachment: restored })
  assert.equal(q.turn.fileScope, 'summary')
  assert.doesNotMatch(requests.at(-1)!, /秋日纸鸢|白露餐厅/)
  const same = await runAgent(v, '只看汇总能确定吗？', {
    ...session,
    attachment: restored,
    confirmLedger: undefined,
  })
  assert.equal(same.turn.fileScope, 'summary')
  assert.doesNotMatch(requests.at(-1)!, /秋日纸鸢|白露餐厅/)
  assert.deepEqual((await db.load()).chats[0].attachmentIds, [context.id])
  db.close()
})

test('明确换话题、切换直连凭据、禁止上传和查月簿都不夹带已保存的原表', async () => {
  const { db, session, first, requests, v } = await setup()
  const active = { ...session, attachment: first.attachment }
  await runAgent(v, '换个话题，写一首关于冬日的短诗', active)
  assert.doesNotMatch(requests.at(-1)!, /白露餐厅|秋日纸鸢|对账表/)
  await runAgent(v, '你能看到月簿吗？', {
    ...active,
    ledgerState: async () => {
      throw Error('无需查账')
    },
  })
  assert.doesNotMatch(requests.at(-1)!, /白露餐厅|秋日纸鸢/)
  const before = requests.length
  for (const q of [
    '不要读取原表',
    '不允许上传附件',
    '不要再发我的账单',
    '请停止引用文件',
    '只在本机看',
  ]) {
    await runAgent(v, q, active)
    assert.equal(requests.length, before, q)
  }
  await runAgent(v, '每个类型都告诉我', { ...active, modelKey: 'different-account' })
  assert.equal(requests.length, before)
  db.close()
})
test('重算和筛选不会反复要授权，同一附件可跨越对话截断，历史淘汰或重置同步清理', async () => {
  const { db, session, first, requests, v } = await setup()
  let active = first.attachment!
  await db.change(() => {}, { turn: first.turn, context: active })
  for (let i = 0; i < 125; i++) {
    const q = ['重新汇总每一类', '只按店铺名汇总', '只根据我发的文件回答', '每个类型都告诉我'][i % 4]
    const out = await runAgent(v, q, { ...session, attachment: active, confirmLedger: undefined })
    assert.equal(out.turn.fileScope, 'full', q)
    assert.match(requests.at(-1)!, /白露餐厅/)
    active = out.attachment!
    await db.change(() => {}, { turn: out.turn, context: active })
  }
  const c = (await db.load()).chats[0]
  assert.equal(c.turns.length, 120)
  assert.equal(c.attachmentIds?.length, 1)
  assert.match(JSON.stringify(await db.attachments(c.id, c.attachmentIds!)), /秋日纸鸢/)
  assert.equal(c.archive, undefined)
  await db.reset()
  assert.deepEqual(await db.attachments(c.id, c.attachmentIds!), [])
  db.close()
})
