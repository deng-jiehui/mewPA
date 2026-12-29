import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { issueInvite } from '../server/access'
import { buildPhone } from '../server/phone'
import { rememberInterrupted } from '../src/core/context'
import { runAgent } from '../src/core/agent'
import { fresh } from '../src/core/state'
import { pairPhone, relayCall } from '../src/core/relay'
import { complete } from '../src/core/model'
import type { Fetcher } from '../src/core/http'

const endpoint = 'https://relay-test.tunnelmole.net/v1'
const origin = 'https://deng-jiehui.github.io'
const direct = {
  ...fresh().settings,
  model: 'demo',
  useModel: true,
  endpoint: 'https://model.example/v1',
}
const messages = [{ role: 'user' as const, content: '写一段问候' }]
const frame = (s: string) =>
  'data: ' +
  JSON.stringify({ choices: [{ index: 0, delta: { content: s }, finish_reason: null }] }) +
  '\r\n\r\n'
const end = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
const enc = new TextEncoder()
function stream() {
  let push!: ReadableStreamDefaultController<Uint8Array>
  let stopped = false
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      push = c
    },
    cancel() {
      stopped = true
    },
  })
  const response = new Response(body, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  })
  return {
    response,
    write: (s: string) => push.enqueue(enc.encode(s)),
    bytes: (b: Uint8Array) => push.enqueue(b),
    done: () => push.close(),
    stopped: () => stopped,
  }
}
async function paired(t: TestContext, fetcher: Fetcher) {
  const invite = issueInvite()
  const api = buildPhone({
    apiKey: 'only-on-computer-secret',
    model: 'demo',
    upstream: direct.endpoint,
    expiresAt: null,
    origins: [origin],
    invite,
    vision: true,
    fetcher,
  })
  t.after(() => api.close())
  const network: Fetcher = async (url, opt) => {
    assert.equal(url, endpoint + '/phone')
    assert.doesNotMatch(String(opt?.body), /你好|世界|问候|only-on-computer-secret/)
    const res = await api.inject({
      url: '/v1/phone',
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      payload: String(opt?.body),
    })
    assert.doesNotMatch(res.body, /你好|世界|问候|only-on-computer-secret/)
    return new Response(res.body, { status: res.statusCode })
  }
  return { relay: await pairPhone({ invite, endpoint }, network), api }
}
const wait = async (condition: () => boolean) => {
  for (let n = 0; n < 150; n++) {
    if (condition()) return
    await new Promise((ok) => setTimeout(ok, 10))
  }
  assert.fail('等待增量或取消信号超时')
}
for (const mode of ['直连', '配对']) {
  test(mode + '在流结束前呈现首段，跨字节拆分中文和表情不乱码，忽略思考与统计字段', async (t) => {
    const src = stream(),
      seen: string[] = []
    const requests: any[] = []
    const send: Fetcher = async (url, opt) => {
      assert.equal(String(url), direct.endpoint + '/chat/completions')
      requests.push(JSON.parse(String(opt?.body)))
      return src.response
    }
    const options = mode === '配对' ? await paired(t, send) : { fetcher: send }
    const task = complete(direct, { ...options, onText: (s) => seen.push(s) }, messages)
    const bytes = enc.encode(
      ': keepalive\r\n\r\ndata: {"choices":[{"delta":{"role":"assistant","reasoning_content":"内部思考"}}]}\n\n' +
        frame('你好🌤️'),
    )
    for (let i = 0; i < bytes.length; i += 2) src.bytes(bytes.slice(i, i + 2))
    await wait(() => seen.length > 0)
    assert.equal(seen.at(-1), '你好🌤️')
    assert.equal(requests[0].stream, true)
    src.write(frame('，世界！') + 'data: {"choices":[],"usage":{"total_tokens":31}}\n\n' + end)
    src.done()
    assert.equal(await task, '你好🌤️，世界！')
    assert.equal(seen.at(-1), '你好🌤️，世界！')
    assert.equal(requests.length, 1)
  })
  test(mode + '生成中断可以立即停止并关闭上游读取，不会继续写入', async (t) => {
    const src = stream(),
      seen: string[] = []
    const c = new AbortController()
    let signal: AbortSignal | undefined
    const send: Fetcher = async (_, opt) => {
      signal = opt?.signal ?? undefined
      return src.response
    }
    const options = mode === '配对' ? await paired(t, send) : { fetcher: send }
    const task = complete(
      direct,
      { ...options, onText: (s) => seen.push(s), signal: c.signal },
      messages,
    )
    src.write(frame('首段'))
    await wait(() => seen.length > 0)
    c.abort()
    await assert.rejects(task, { name: 'AbortError' })
    await wait(() => signal?.aborted === true && src.stopped())
    assert.equal(seen.at(-1), '首段')
  })
}
test('中途断开及非正常结束不当作完整回答，单个响应内允许网关退回 JSON', async () => {
  const seen: string[] = []
  const once = async (body: string, type = 'text/event-stream') =>
    complete(
      direct,
      {
        onText: (s) => seen.push(s),
        fetcher: async () => new Response(body, { headers: { 'content-type': type } }),
      },
      messages,
    )
  await assert.rejects(once(frame('截断')))
  await assert.rejects(once(frame('内容') + end.replace('"stop"', '"length"')))
  await assert.rejects(
    once(frame('内容') + 'data: {"choices":[{"delta":{"tool_calls":[{}]}}]}\n\n' + end),
  )
  assert.equal(
    await once('{"choices":[{"message":{"content":"正常回答"}}]}', 'application/json'),
    '正常回答',
  )
  assert.equal(seen.at(-1), '正常回答')
})
test('配对端不能回传跨分片的密钥、隐藏推理标签或执行工具', async (t) => {
  for (const chunks of [
    ['开头only-on-', 'computer-secret'],
    ['可见<th', 'ink>隐藏'],
  ]) {
    const seen: string[] = []
    const { relay } = await paired(
      t,
      async () =>
        new Response(chunks.map(frame).join('') + end, {
          headers: { 'content-type': 'text/event-stream' },
        }),
    )
    await assert.rejects(complete(direct, { relay, onText: (s) => seen.push(s) }, messages))
    assert.doesNotMatch(seen.join(''), /only-on|computer-secret|<th|隐藏/i)
  }
})
test('配对撤销同时终止正在读取的上游', async (t) => {
  const src = stream()
  const { relay } = await paired(t, async () => src.response)
  const seen: string[] = []
  const task = complete(direct, { relay, onText: (s) => seen.push(s) }, messages)
  src.write(frame('你好'))
  await wait(() => seen.length > 0)
  const stopped = assert.rejects(task)
  await relayCall({ relay }, 'disconnect', {})
  await stopped
  await wait(src.stopped)
})
test('月簿规划和小票结构化内容不显示在输出气泡中', async () => {
  const v = fresh()
  v.settings = direct
  const visible: string[] = []
  const r = await runAgent(v, '本月支出多少', {
    onText: (text) => visible.push(text),
    mode: 'deep',
    ledgerState: async () => ({ version: 1, rows: [] }),
    confirmLedger: async () => false,
    fetcher: async (_, opt) => {
      assert.equal(JSON.parse(String(opt?.body)).stream, false)
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: 'query',
                metric: 'net',
                group: 'total',
                from: '2026-01-01',
                to: '2026-01-31',
              }),
            },
          },
        ],
      })
    },
  })
  assert.equal(r.cancelled, true)
  assert.deepEqual(visible, [])
})

test('打断后接续上一个问题和已显示文字，不能跨会话或跨模型', async () => {
  const v = fresh()
  v.settings = direct
  const live = { id: 'thread', at: 0, turns: [] }
  const src = stream(),
    signal = new AbortController()
  let safe: string | undefined,
    text = ''
  const question = '海报主色是琥珀色，帮我写一份说明。'
  const first = runAgent(v, question, {
    chat: live.id,
    signal: signal.signal,
    onText: (s) => {
      text = s
    },
    onContext: (id) => {
      safe = id
    },
    fetcher: async () => src.response,
  })
  src.write(frame('场地选择月台北侧'))
  await wait(() => !!text)
  signal.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.ok(safe)
  rememberInterrupted(live, {
    id: 'cut',
    at: Date.now(),
    question,
    answer: text,
    audience: safe,
    paired: false,
  })
  for (const [chat, model] of [
    ['thread', 'demo'],
    ['new', 'demo'],
    ['thread', 'other'],
  ]) {
    const calls: string[] = []
    await runAgent({ ...v, settings: { ...direct, model } }, '那地点和颜色是什么？', {
      chat,
      liveChat: live,
      fetcher: async (_, opt) => {
        calls.push(String(opt?.body))
        return Response.json({ choices: [{ message: { content: '下一条回答' } }] })
      },
    })
    if (chat === 'thread' && model === 'demo') {
      assert.match(calls[0], /琥珀色/)
      assert.match(calls[0], /月台北侧/)
      assert.match(calls[0], /中断|未完成/)
    } else assert.doesNotMatch(calls[0], /琥珀色|月台北侧/)
  }
  assert.equal(v.chats.length, 0)
})

test('停止先于大请求到达时拒绝后续启动，校验模型、输出位置和任务身份', async (t) => {
  const src = stream()
  let requests = 0
  const { relay } = await paired(t, async () => {
    requests++
    return src.response
  })
  const id = crypto.randomUUID()
  const chat = { model: 'demo', messages, stream: true, max_tokens: 100 }
  const call = (payload: object) => relayCall({ relay }, 'stream', payload)
  await call({ op: 'stop', id })
  await assert.rejects(call({ op: 'start', id, chat }), { status: 409 })
  await assert.rejects(
    call({ op: 'start', id: crypto.randomUUID(), chat: { ...chat, model: 'other' } }),
    { status: 400 },
  )
  await assert.rejects(call({ op: 'start', id: crypto.randomUUID(), chat: { ...chat, tools: [] } }), {
    status: 400,
  })
  assert.equal(requests, 0)
  const active = crypto.randomUUID()
  const first = call({ op: 'start', id: active, chat })
  src.write(frame('第一段'))
  const part = await first
  assert.deepEqual(part, {
    connection: { model: 'demo', expiresAt: null, vision: true, streaming: true, longFiles: true },
    id: active,
    offset: 0,
    delta: '第一段',
    done: false,
  })
  await assert.rejects(call({ op: 'start', id: active, chat }), { status: 409 })
  await assert.rejects(call({ op: 'read', id: active, offset: 0 }), { status: 409 })
  await assert.rejects(call({ op: 'read', id: crypto.randomUUID(), offset: 3 }), { status: 404 })
  assert.equal(requests, 1)
  await call({ op: 'stop', id: active })
  await wait(src.stopped)
})
test('没有声明增量能力的旧电脑使用原来的单次回复', async (t) => {
  const { relay } = await paired(t, async (_, opt) => {
    assert.equal(JSON.parse(String(opt?.body)).stream, false)
    return Response.json({ choices: [{ message: { content: '单次回复' } }] })
  })
  const result = await complete(
    direct,
    { relay: { ...relay, streaming: undefined }, onText: () => assert.fail('不能伪造流式') },
    messages,
  )
  assert.equal(result, '单次回复')
})
test('带密钥的失败响应不显示原文，安全标志跨片段也不漏出', async () => {
  const data = frame('正文') + frame('only-on') + frame('-computer-secret') + end
  const seen: string[] = []
  await assert.rejects(
    complete(
      direct,
      {
        fetcher: async () => new Response(data),
        onText: (v) => seen.push(v),
        modelKey: 'only-on-computer-secret',
      },
      messages,
    ),
  )
  assert.deepEqual(seen, ['正文'])
})

test('文件打断续问仅衔接已生成的文字，不重发原文或文件名', async () => {
  const v = fresh()
  v.settings = direct
  const live = { id: 'file-chat', at: 0, turns: [] }
  const src = stream(),
    request = new AbortController()
  let audience: string | undefined,
    answer = ''
  const question = '文件里的活动在哪里？'
  const invoke = runAgent(v, question, {
    files: [
      { name: 'draft-private.txt', format: 'txt', size: 99, text: '保密片段 QD-417，活动在竹林茶室。' },
    ],
    chat: live.id,
    signal: request.signal,
    onText: (s) => (answer = s),
    onContext: (id) => (audience = id),
    fetcher: async () => src.response,
  })
  src.write(frame('地点是竹林茶室。'))
  await wait(() => !!answer)
  request.abort()
  await assert.rejects(invoke, { name: 'AbortError' })
  assert.ok(audience)
  rememberInterrupted(live, {
    id: 'file-stop',
    at: Date.now(),
    question,
    answer,
    modality: 'file',
    audience,
    paired: false,
  })
  let prompt = ''
  await runAgent(v, '刚才这份文件中的活动地点是什么？', {
    chat: live.id,
    liveChat: live,
    fetcher: async (_, opt) => {
      prompt = String(opt?.body)
      return Response.json({ choices: [{ message: { content: '竹林茶室' } }] })
    },
  })
  assert.match(prompt, /竹林茶室/)
  assert.match(prompt, /未完成|中断/)
  assert.doesNotMatch(prompt, /QD-417|draft-private|保密片段/)
  let next = ''
  await runAgent(v, '写一首关于山峰的短诗。', {
    chat: live.id,
    liveChat: live,
    fetcher: async (_, opt) => {
      next = String(opt?.body)
      return Response.json({ choices: [{ message: { content: '山野' } }] })
    },
  })
  assert.doesNotMatch(next, /竹林茶室|QD-417/)
})
