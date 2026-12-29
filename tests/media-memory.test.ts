import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPhone } from '../server/phone'
import { issueInvite } from '../server/access'
import { makeLink, pairPhone, parsePair } from '../src/core/relay'
import { commitResult, runAgent, type Session } from '../src/core/agent'
import { fresh, type Chat, type Turn } from '../src/core/state'
import { rememberInChat } from '../src/core/context'
import { confirmMedia, mediaDraft } from '../src/core/mediaMemory'
import { forget, learn } from '../src/core/memory'
import { pack } from '../src/core/portable'
import { libraryItems } from '../src/ui/Personal'
const jpeg =
  'data:image/jpeg;base64,' +
  Buffer.from([255, 216, 255, 224, ...new Uint8Array(1000), 255, 217]).toString('base64')
const thumb =
  'data:image/jpeg;base64,' +
  Buffer.from([255, 216, 255, 224, ...new Uint8Array(140), 255, 217]).toString('base64')
const ledger = async () => null

test('图片内容自动衔接本会话，不回传图片字节，跨会话只使用确认过的本机摘要', async (t) => {
  const invite = issueInvite(),
    origin = 'https://deng-jiehui.github.io'
  const upstream: any[] = []
  const app = buildPhone({
    invite,
    model: 'sample',
    vision: true,
    apiKey: 'fixture-med',
    upstream: 'https://model.example/v1',
    origins: [origin],
    expiresAt: Date.now() + 3600000,
    fetcher: async (_u, init) => {
      upstream.push(JSON.parse(String(init?.body)))
      return Response.json({
        choices: [
          {
            message: { content: upstream.length === 1 ? '照片中有一只橘猫，佩戴蓝色小围巾。' : '好。' },
          },
        ],
      })
    },
  })
  t.after(() => app.close())
  const relay = await pairPhone(
    parsePair(makeLink('https://fixture-med.tunnelmole.net', invite))!,
    async (u, init) => {
      const result = await app.inject({
        url: new URL(String(u)).pathname,
        method: 'POST',
        payload: String(init?.body),
        headers: { origin, 'content-type': 'application/json' },
      })
      return new Response(result.body, { status: result.statusCode })
    },
  )
  const v = fresh(),
    live: Chat = { id: 'x', at: 0, turns: [] }
  const s: Session = { relay, chat: 'x', ledger, liveChat: live }
  const pic = (await runAgent(v, '看图描述衣饰', { ...s, pictures: [jpeg] })).turn
  assert.equal(pic.modality, 'image')
  rememberInChat(live, pic, false)
  assert.doesNotMatch(JSON.stringify(live), /base64/)
  await runAgent(v, '它的围巾是什么颜色？', s)
  assert.match(JSON.stringify(upstream.at(-1)), /蓝色小围巾/)
  assert.doesNotMatch(JSON.stringify(upstream.at(-1)), /base64/)
  await runAgent(v, '你看到了什么？', { ...s, chat: 'other' })
  assert.doesNotMatch(JSON.stringify(upstream.at(-1)), /橘猫|围巾|base64/)
  assert.equal(v.memories.length, 0)
  const saved = confirmMedia(v, pic, mediaDraft(pic), [thumb])
  assert.equal(saved.media?.thumbnails?.[0], thumb)
  assert.ok(!JSON.stringify(v).includes(jpeg))
  assert.ok(!pack(v).includes('base64'))
  assert.equal(libraryItems(v, 'all', '图片', [])[0].id, saved.id)
  const calls = upstream.length
  const found = await runAgent(v, '我保存的图片里有什么？', { ...s, chat: 'other' })
  assert.match(found.turn.answer, /蓝色小围巾/)
  assert.deepEqual(found.turn.trace.notes, [saved.id])
  assert.equal(upstream.length, calls)
  const version = learn(v, '橘猫戴着蓝色围巾', Date.now() + 1, 'manual', { replace: saved.id })
  assert.equal(version.media?.thumbnails?.[0], thumb)
  forget(v, saved.id)
  assert.ok(!JSON.stringify(v).includes(thumb))
  assert.equal(v.memories.length, 0)
})
test('语音只保存本人确认的转写；文件只保留摘要，原文、原名和音频不进入长期记忆', async () => {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    model: 'demo',
    endpoint: 'https://model.example/v1',
    autoWeb: false,
  })
  const inputs: string[] = []
  const s: Session = {
    chat: 'x',
    ledger,
    fetcher: async (_u, init) => {
      inputs.push(String(init?.body))
      return Response.json({ choices: [{ message: { content: '风铃计划安排在秋季。' } }] })
    },
  }
  const voice = (await runAgent(v, '风铃计划安排在周六上午', { ...s, voiceInput: true })).turn
  assert.equal(voice.modality, 'voice')
  assert.equal(mediaDraft(voice), voice.question)
  const long = '草稿'.repeat(190) + '确认稿在周六'
  const transcript = confirmMedia(v, voice, long, [])
  assert.equal(transcript.media?.transcript, long)
  assert.equal(libraryItems(v, 'all', '确认稿', [])[0].id, transcript.id)
  const f = await runAgent(v, '总结文档', {
    ...s,
    files: [{ name: '测试文件.txt', size: 20, format: 'txt', text: '原文秘密词 CYAN-88' }],
  })
  const live: Chat = { id: 'x', at: 1, turns: [] }
  rememberInChat(live, f.turn, false)
  await runAgent(v, '这份文件的结论呢？', { ...s, liveChat: live })
  assert.match(inputs.at(-1)!, /安排在秋季/)
  assert.doesNotMatch(inputs.at(-1)!, /CYAN-88|测试文件/)
  const memo = confirmMedia(v, f.turn, mediaDraft(f.turn), [])
  assert.equal(memo.media?.kind, 'file')
  assert.match(memo.text, /风铃计划/)
  commitResult(v, 'x', f)
  assert.doesNotMatch(JSON.stringify(v), /CYAN-88|测试文件|base64|data:audio/)
})
test('敏感内容、收据和临时模式不能进入长期媒体记忆，拒绝原图和不受信任的预览地址', () => {
  const v = fresh()
  const mock: Turn = {
    evidence: [],
    id: 'test',
    question: '请看照片',
    answer: '一张照片',
    topic: 'chat',
    at: 1,
    pictures: [jpeg],
    modality: 'image',
    trace: { queries: [], channels: [], at: 1, notes: [], applied: [], warnings: [], method: 'model' },
  }
  for (const any of [mock, { ...mock, task: { kind: 'ledger' } as any }, { ...mock, temporary: true }]) {
    assert.throws(() =>
      confirmMedia(v, any, '记录', [any === mock ? 'https://external.invalid/track' : thumb]),
    )
  }
  assert.throws(() => confirmMedia(v, mock, '验证码 234567', [thumb]))
  assert.throws(() => confirmMedia(v, mock, '照片', [jpeg]))
  v.settings.memory = false
  assert.throws(() => confirmMedia(v, mock, '我看到了白鹭', [thumb]))
  assert.equal(v.memories.length, 0)
})

// 真实对照曾在摘要已含观察结果时仍返回三个“未提供”。回放这个回答，检查界面保留原始依据。
test('图片追问紧邻当前问题，模型漏答时明确展示先前描述，不声称重看了原图', async () => {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    endpoint: 'https://demo.example/v1',
    model: 'demo',
    autoWeb: false,
  })
  const liveChat: Chat = { id: 'test-1', at: 0, turns: [] }
  let answer = '纪念章编号 WAVE-602，图案是金色海马，底色为墨绿。'
  let last: any
  const s: Session = {
    chat: liveChat.id,
    temporary: true,
    ledger,
    liveChat,
    fetcher: async (_u, init) => {
      last = JSON.parse(String(init?.body))
      return Response.json({ choices: [{ message: { content: answer } }] })
    },
  }
  const pic = await runAgent(v, '描述这张照片的编号和配色。', { ...s, pictures: [jpeg] })
  rememberInChat(liveChat, pic.turn, true)
  answer = '简短一些。'
  for (let i = 0; i < 8; i++) {
    const filler = await runAgent(v, '润色第 ' + i + ' 份引导文案。', s)
    rememberInChat(liveChat, filler.turn, true)
  }
  answer = '未提供|未提供|未提供'
  const result = await runAgent(v, '刚才的纪念章照片编号、图案和底色是什么？', s)
  assert.match(last.messages.at(-1).content, /WAVE-602/)
  assert.doesNotMatch(JSON.stringify(last), /base64/)
  assert.ok(result.volatile)
  assert.match(result.turn.answer, /先前|此前/)
  assert.match(result.turn.answer, /金色海马/)
  assert.equal(result.turn.trace.method, 'recall')
  assert.equal(result.turn.mediaReference?.id, pic.turn.id)
  assert.equal(result.turn.task, undefined)
})
test('新问题不相关时不把私密附件描述交给模型或传给新服务', async () => {
  const v = fresh()
  Object.assign(v.settings, {
    useModel: true,
    endpoint: 'https://demo.example/v1',
    model: 'demo',
    autoWeb: false,
  })
  const liveChat: Chat = { id: 'test-2', at: 0, turns: [] }
  let request = ''
  const s: Session = {
    chat: liveChat.id,
    ledger,
    liveChat,
    fetcher: async (_u, init) => {
      request = String(init?.body)
      return Response.json({ choices: [{ message: { content: '之前的图片是橙色水壶' } }] })
    },
  }
  const pic = await runAgent(v, '描述图里的物体。', { ...s, pictures: [jpeg] })
  rememberInChat(liveChat, pic.turn, false)
  await runAgent(v, '请写一首关于冬日的短诗。', s)
  assert.doesNotMatch(request, /橙色水壶/)
  v.settings.endpoint = 'https://elsewhere.example/v1'
  await runAgent(v, '刚才图片里有什么？', s)
  assert.doesNotMatch(request, /橙色水壶/)
})
