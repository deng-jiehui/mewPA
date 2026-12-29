import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { appendTurn, audienceFor, historyFor, attachmentReference } from '../src/core/context'
import { fitMessages, type Message } from '../src/core/contextPlan'
import { emptyTrace, fresh, type Chat, type Turn } from '../src/core/state'
import { installSynsets, expansions } from '../src/core/synsets'
import { installEncoder } from '../src/core/semantic'
import { learn, rankMemories, forget } from '../src/core/memory'

test('词网校验和单跳扩展，不匹配无关英文标识', async () => {
  const bytes = new Uint8Array(readFileSync('public/synsets.txt'))
  await installSynsets(bytes)
  assert.ok(expansions('自行车在哪里').has('单车'))
  assert.equal(expansions('TEST-012').size, 0)
  bytes[17] ^= 31
  await assert.rejects(installSynsets(bytes))
  assert.ok(expansions('自行车在哪里').has('单车'))
})
const recipient = 'acbd'.repeat(8)
const q1 = '散场后我自己的自行车在哪个地方取？前面篮子里的雨具是什么颜色？'
const q2 = '杏仁巷右手边的摊位卖什么，摊布是什么颜色？'
const paper = '去的时候我把单车锁在柳湾渡口旁边，车篮里放着一把浅紫色的折叠伞。'
const street = '上回走过杏仁巷时，右手边摊位卖的是薄荷糖，摊布是藏青色。'
function row(i: number, q: string, a: string, owner = recipient): Turn {
  const at = 1798400000000 + i * 1000
  return {
    id: 'r' + i,
    at,
    question: q,
    answer: a,
    topic: 'chat',
    evidence: [],
    trace: { ...emptyTrace(at), audience: owner, method: 'model' },
  }
}
function story(n: number, seed: Record<number, Turn> = {}) {
  const chat: Chat = { id: 'demo', at: 1, turns: [] }
  for (let i = 1; i <= n; i++) {
    const label = [
      '展台布置',
      '门廊灯光',
      '插画选稿',
      '小组分工',
      '纸张颜色',
      '休息区',
      '手工坊',
      '桌面设计',
    ][i % 8]
    appendTurn(
      chat,
      seed[i] ??
        row(i, '请修改第 ' + i + ' 页的' + label + '段落。', '我把' + label + '的标题改得更短了。'),
    )
  }
  return chat
}
function ask(chat: Chat, q: string, owner = recipient) {
  const base: Message[] = [
    { role: 'system', content: '本轮任务优先。' },
    { role: 'user', content: q },
  ]
  return fitMessages(base, chat, owner, undefined, q)
}
test('旧失败回归，跨词面和问法召回原句，避免带上数千字无关历史', async () => {
  await installSynsets(new Uint8Array(readFileSync('public/synsets.txt')))
  await installEncoder(new Uint8Array(readFileSync('public/words.bin')))
  const v = story(82, {
    22: row(22, paper, '回来时沿着原路走即可。'),
    79: row(79, '同行的三轮车临时停靠东亭。', '这是另一辆车。'),
  })
  const { messages, stats } = ask(v, q1)
  assert.match(JSON.stringify(messages), /柳湾渡口/)
  assert.match(JSON.stringify(messages), /浅紫色/)
  assert.ok(stats.recalled > 0)
  assert.ok(JSON.stringify(messages).length < 1700)
})
test('380 轮后保留第 32 轮的普通观察，序列化重开后仍能按原文提取', () => {
  const original = story(380, { 32: row(32, street, '那条巷子很热闹。') })
  const copy = JSON.parse(JSON.stringify(original))
  assert.equal(copy.turns.length, 120)
  assert.ok((copy.archive?.length ?? 0) <= 192)
  const result = ask(copy, q2)
  assert.match(JSON.stringify(result.messages), /薄荷糖/)
  assert.match(JSON.stringify(result.messages), /藏青色/)
  assert.ok(result.stats.archived > 0)
  assert.ok(JSON.stringify(result.messages).length < 1800)
})
test('跨段实体链必须保留中间映射，重复的通用模板不挤占主要空间', () => {
  const c = story(159, {
    11: row(11, '沉香组负责的展品叫冬日邮筒。', '了解。'),
    44: row(44, '冬日邮筒暂存在代号 FOG-220 的箱子里。', '注意封装。'),
    93: row(93, 'FOG-220 交给了出发点东边的朴树仓。', '收到。'),
  })
  const p = JSON.stringify(ask(c, '请按沉香组的展品、箱号、交接地点梳理。').messages)
  for (const s of ['冬日邮筒', 'FOG-220', '朴树仓']) assert.ok(p.includes(s))
  assert.ok(p.length < 1600)
})
test('另一个服务及未获授权的长期记忆不能进入深层记录，遗忘和重开一致', async () => {
  const state = fresh()
  state.settings.endpoint = 'https://demo.invalid/v1'
  const current = await audienceFor(state.settings)
  const c = story(490, {
    3: row(3, '别处的门把手为珊瑚粉', '其他连接。', current),
    4: row(4, '问到杏仁巷时的记录', '有一把月白色扇子。'),
    7: { ...row(7, '不应留下的语句', '密钥请保管好'), localOnly: true },
    16: {
      ...row(16, '只给模型看的背景', '授权信息'),
      trace: { ...row(16, 'x', 'y').trace, notes: ['other'] },
    },
  })
  state.chats = [c]
  const m = learn(state, '月白色扇子', 1, 'manual', { sourceTurn: 'r4' })
  const visible = JSON.stringify(historyFor(c, recipient))
  assert.match(visible, /月白色扇子/)
  assert.doesNotMatch(visible, /珊瑚粉|不应留下|授权信息/)
  assert.match(JSON.stringify(historyFor(c, current)), /珊瑚粉/)
  forget(state, m.id)
  const restored = JSON.parse(JSON.stringify(state.chats[0]))
  assert.doesNotMatch(JSON.stringify(historyFor(restored, recipient)), /月白色扇子|杏仁巷/)
  assert.match(JSON.stringify(historyFor(restored, current)), /珊瑚粉/)
})
test('跨会话笔记同义匹配，关闭记忆和过期项仍严格排除', async () => {
  await installSynsets(new Uint8Array(readFileSync('public/synsets.txt')))
  const state = fresh()
  learn(state, '单车停靠在银杏渡口', 1, 'manual')
  learn(state, '自行车以前停在木棉路', 1, 'manual', { until: 3 })
  learn(state, '超市在体育场西门', 1, 'manual')
  const res = rankMemories(state, '我的自行车要去哪里找', 5)
  assert.match(res[0]?.text ?? '', /银杏渡口/)
  assert.ok(!res.some((m) => m.text.includes('木棉路')))
  state.settings.memory = false
  assert.equal(rankMemories(state, '自行车', 5).length, 0)
})

test('两千轮后压缩页有容量上限，异常单页不会妨碍读取其他证据', () => {
  const c = story(2010)
  assert.ok(c.retained)
  assert.ok(c.retained.pages.length > 2 && c.retained.pages.length <= 32)
  assert.ok(c.retained.pending.length < 32)
  assert.ok(c.retained.pages.reduce((s, p) => s + p.data.length, 0) <= 128 * 1024)
  const original = historyFor(c, recipient)
  const damaged = structuredClone(c)
  const lost = damaged.retained!.pages[0]
  lost.data = '!bad!'
  assert.equal(historyFor(damaged, recipient).length, original.length - lost.count)
  lost.data = c.retained.pages[0].data
  lost.bytes = 2 ** 29
  assert.equal(historyFor(damaged, recipient).length, original.length - lost.count)
  assert.deepEqual(historyFor(c, 'another'), [])
  assert.ok(original.length <= 120 + 192 + 1024 + 31)
})
test('深层归档跨服务隔离，删记录和损坏页都不能从查询中重新暴露原文', () => {
  const base = story(500, {
    4: row(4, '灯罩是黛蓝色藤编的', '被指定遗忘的灯罩'),
    5: row(5, '罗盘的外壳是磨砂红铜', '留存的罗盘'),
  })
  const v = fresh()
  v.chats.push(base)
  assert.ok(JSON.stringify(historyFor(base, recipient)).includes('磨砂红铜'))
  assert.ok(JSON.stringify(historyFor(base, recipient)).includes('黛蓝色藤编'))
  forget(v, learn(v, '黛蓝色藤编', Date.now(), 'manual').id)
  const after = historyFor(JSON.parse(JSON.stringify(v.chats[0])), recipient)
  assert.ok(!JSON.stringify(after).includes('被指定遗忘'))
  assert.ok(JSON.stringify(after).includes('留存的罗盘'))
  assert.ok(!JSON.stringify(historyFor(v.chats[0], 'new-target')).includes('磨砂红铜'))
})
test('同类多份附件追问优先匹配具体对象，不能一律引用最后一份', () => {
  const c = story(5, {
    2: { ...row(2, '分析机场平面图中的出口', '机场平面图的出口编号是 AIR-47。'), modality: 'image' },
    4: { ...row(4, '说明公园平面图中的入口', '公园入口是竹林门。'), modality: 'image' },
  })
  assert.match(attachmentReference(c, '机场图片的出口编号是什么', recipient)!.text, /AIR-47/)
  assert.match(attachmentReference(c, '最后一张图片是什么', recipient)!.text, /竹林门/)
  assert.equal(attachmentReference(c, '之前的图片里有什么', 'elsewhere'), undefined)
})
test('长会话分开记录扫描字符和实际组装字符，模板干扰不应追平预算', () => {
  const c = story(620, { 10: row(10, '紫藤书房在灰色风车后面。', '到时再看。') })
  const r = ask(c, '紫藤书房在什么位置？')
  assert.ok(r.stats.sentChars! < r.stats.historyChars! * 0.1)
  assert.match(JSON.stringify(r.messages), /灰色风车/)
  assert.ok(r.stats.retained)
  assert.ok(r.stats.sentChars! < 1000)
  assert.ok(!JSON.stringify(r.stats).includes('风车'))
})

test('改写导致分词边界改变时，罕见汉字共同命中补足漏选证据，重复或多义不盲补', async () => {
  const { coverageGap } = await import('../src/core/coverage')
  const noise = Array.from({ length: 64 }, (_, i) => ({
    q: '调整第' + i + '页活动海报进入说明。',
    a: '改好标题和行距了。',
  }))
  const rows = [...noise, { q: '我带来的雕花茶具搁在灰色木格里。', a: '清楚。' }]
  assert.equal(coverageGap(rows, '雕刻的茶杯该去哪取', '活动海报'), 64)
  assert.equal(coverageGap(rows, '雕刻的茶杯该去哪取', '雕花茶具'), undefined)
  assert.equal(coverageGap(rows, '今天的茶话会', ''), undefined)
  assert.equal(
    coverageGap([...rows, { q: '雕像外面有个茶摊。', a: '嗯。' }], '雕刻的茶杯该去哪取', ''),
    undefined,
  )
})
