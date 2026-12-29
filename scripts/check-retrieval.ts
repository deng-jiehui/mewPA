// 复现 1.6 的检索压力测试。只检查最终请求中是否包含正确位置，不给回答打分。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runAgent } from '../src/core/agent'
import { appendTurn, audienceFor, historyFor } from '../src/core/context'
import { fresh, emptyTrace, type Chat } from '../src/core/state'
import { installEncoder } from '../src/core/semantic'
import { installSynsets, hasSynsets } from '../src/core/synsets'

globalThis.fetch = async () => {
  throw Error('离线复核不能联网')
}
const args = process.argv.slice(2)
assert.ok(
  args.every((arg) => ['--vectors-only', '--json', '--check'].includes(arg)),
  '仅支持 --vectors-only、--json 和 --check',
)
const vectorsOnly = args.includes('--vectors-only')
const resource = (name: string) =>
  new Uint8Array(readFileSync(new URL('../public/' + name, import.meta.url)))
await installEncoder(resource('words.bin'))
if (!vectorsOnly) await installSynsets(resource('synsets.txt'))
assert.equal(hasSynsets(), !vectorsOnly)

const topics = [
  '水彩课堂',
  '雨天寄存',
  '小剧场',
  '夜航体验',
  '志愿者小站',
  '香料市集',
  '树叶工坊',
  '亲子工作台',
  '清晨摆渡',
  '科普角',
  '钓鱼课堂',
  '傍晚茶会',
  '流星展区',
  '气象站',
  '候场区',
  '阅读台',
  '茶点区',
  '雨伞架',
  '水车模型',
  '天台花园',
  '暖房',
  '候车凳',
  '走廊窗贴',
  '平面导览',
  '路口立牌',
  '无障碍坡道',
  '布展手册',
  '嘉宾手卡',
]
const jobs = [
  '把标题改得容易读一点',
  '展示词精简两句',
  '补一条礼貌的提示',
  '再做个给小朋友看的版本',
  '写一个不超过十个字的标题',
  '拿掉宣传语里的夸张形容词',
  '把说明语气改得轻松一点',
  '给这页配一个短副标题',
  '再给一个极简版本',
  '把最后一句换成邀请的口气',
  '重新梳理这页介绍',
  '去掉重复的标点',
]
const actions = [
  '保留活动名称，细节放在第二行。',
  '我把首句改成了邀请语。',
  '用动词开头，去掉了套话。',
  '建议把主要信息放在首句，结尾再提示方向。',
  '保留原内容，把长句压成两句。',
  '用具体的场景替换笼统的形容词。',
  '先说用途，再说位置。',
  '简化了说明，留下最常用的表达。',
  '改成适合早上播报的短句。',
  '口语版的语气已放松。',
  '调整好了版面文案，下一页沿用同样字号。',
  '简版用一个短标题引出活动。',
  '请大家到场后留意入口旁的说明。',
]
function filler(n: number, id: number) {
  return Array.from({ length: n }, (_, j) => {
    const topic = topics[(j * 11 + id * 3) % topics.length]
    return {
      q: '第' + (1 + j) + '页是' + topic + '，' + jobs[(j * 7 + id) % jobs.length] + '。',
      a: topic + '：' + actions[(j * 5 + id) % actions.length],
    }
  })
}

// 固定背景与原始对照第 11 题完全一致，保证两种资源配置只差词网。
const source = filler(380, 11)
source[31] = { q: '上回走过杏仁巷时，右手边摊位卖的是薄荷糖，摊布是藏青色。', a: '那条巷子很热闹。' }
source[377] = { q: '樱桃巷右手边卖的是桂花糕，摊布是浅黄色。', a: '这条街也很适合逛。' }
const goods = [
  ['单车', '自行车'],
  ['手提箱', '行李箱'],
  ['围脖', '围巾'],
  ['风筝', '纸鸢'],
  ['相机', '照相机'],
  ['钢笔', '自来水笔'],
  ['雨靴', '水鞋'],
  ['耳麦', '头戴式耳机'],
  ['便当盒', '饭盒'],
  ['随身听', '音乐播放器'],
]
const distractors =
  '收音机 玻璃壶 帆布鞋 笔记本 纪念章 明信片 古筝 保温杯 雨衣 小提琴 护膝 背包 披肩 胸针 领带 桌布 钢尺 香薰 遮阳帽 手电筒'.split(
    ' ',
  )
const start = 1798400000000
const endpoint = 'https://model.example/v1'

async function probe(length: number, pos: number, i: number, mixed: boolean) {
  const where = Math.max(1, Math.round(pos * length))
  const [word, alias] = goods[i]
  const v = fresh()
  Object.assign(v.settings, { useModel: true, endpoint, model: 'gpt-6.1-terra', autoWeb: false })
  const scope = await audienceFor(v.settings)
  const chat: Chat = { id: 'stress', at: start, turns: [] }
  const mark = '石青亭' + String(57 + i) + '号格'
  const fact = '我的' + word + '放在' + mark + '，旁边没有其他物品。'
  const decoys = new Map<number, string>()
  if (mixed)
    distractors.forEach((_, p) => {
      const slot = Math.floor(((p + 0.5) * length) / distractors.length)
      decoys.set(
        slot,
        '我的' +
          distractors[(p + i * 3) % distractors.length] +
          '放在月明坊' +
          String(12 + p) +
          '号格，旁边没有其他物品。',
      )
    })
  for (let j = 0; j < length; j++) {
    const at = start + 1000 * j
    const inserted = j === where - 1 ? fact : decoys.get(j)
    appendTurn(chat, {
      question: inserted ?? source[j].q,
      answer: inserted ? '好的。' : source[j].a,
      topic: 'chat',
      id: 't-' + j,
      at,
      evidence: [],
      trace: { ...emptyTrace(at), audience: scope, method: 'model' },
    })
  }
  v.chats = [chat]
  const stored = chat.turns.some((t) => t.question.includes(mark))
    ? 'history'
    : chat.archive?.some((a) => a.q.includes(mark))
      ? 'archive'
      : historyFor(chat, scope).some((e) => e.q.includes(mark))
        ? 'retained'
        : 'evicted'
  const rows = []
  for (const [type, keyword] of [
    ['literal', word],
    ['alias', alias],
    ['wording', word],
    ['paraphrase', alias],
  ]) {
    const question = ['literal', 'alias'].includes(type)
      ? '我的' + keyword + '放在什么地方？'
      : '我要去哪里取回' + keyword + '？'
    let payload = ''
    const result = await runAgent(v, question, {
      chat: chat.id,
      mode: 'auto',
      ledger: async () => null,
      now: start + 1000 * length,
      fetcher: async (u, opt) => {
        assert.equal(u, endpoint + '/chat/completions')
        assert.equal(payload, '')
        assert.ok(typeof opt?.body === 'string')
        payload = opt.body
        return Response.json({ choices: [{ message: { content: '仅检查输入' } }] })
      },
    })
    assert.ok(payload)
    assert.equal(result.turn.trace.method, 'model')
    rows.push({
      length,
      pos,
      where,
      word,
      alias,
      question,
      type,
      stored,
      present: payload.includes(mark),
      method: result.turn.trace.method,
      chars: payload.length,
    })
  }
  return rows
}
async function suite(mixed: boolean) {
  const rows = []
  for (const length of mixed ? [82, 168, 380] : [12, 35, 82, 168, 260, 380])
    for (const pos of [0.1, 0.3, 0.5, 0.7, 0.9])
      for (let i = 0; i < goods.length; i++) rows.push(...(await probe(length, pos, i, mixed)))
  assert.equal(rows.length, mixed ? 600 : 1200)
  return rows
}
const report = { retrieval: await suite(false), mixed: await suite(true) }
if (args.includes('--json'))
  console.log(JSON.stringify({ resources: { encoder: true, synsets: hasSynsets() }, ...report }))
else {
  console.log(vectorsOnly ? '词向量，未加载词网' : '词向量和中文词网')
  for (const [name, rows] of Object.entries(report)) {
    const misses = rows.filter((row) => !row.present)
    console.log(
      name,
      rows.length - misses.length + '/' + rows.length,
      '未命中',
      misses.length,
      '已被淘汰',
      rows.filter((row) => row.stored === 'evicted').length,
    )
    if (misses.length) console.log('未命中的问法', [...new Set(misses.map((row) => row.question))])
  }
}

// 按完整分组守住 1.6 的基线。输出所有漏检，避免用单条特例抬高命中率。
if (args.includes('--check')) {
  assert.ok(
    report.retrieval.every((r) => r.present),
    '普通组低于 1.6 的 1200/1200',
  )
  assert.ok(report.mixed.filter((r) => r.present).length >= 585, '同类干扰组低于 1.6 的 585/600')
  assert.ok(
    Object.values(report).every((rows) => rows.every((r) => r.stored !== 'evicted')),
    '目标记录在检索前已被淘汰',
  )
}
