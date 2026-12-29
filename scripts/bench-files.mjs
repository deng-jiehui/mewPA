// 默认只解析虚构样本。真实调用只在显式选择版本并设置请求上限时执行。
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { cases } from './file-cases.mjs'

globalThis.DOMParser = DOMParser
const variant = process.argv[2] ?? 'dry'
const live = ['old', 'new'].includes(variant)
const selected = new Set(process.argv.slice(3))
const extended = selected.delete('--extended')
const env = process.env
const root = variant === 'old' ? resolve(env.MEW_BENCH_BASE) : process.cwd()
const load = (p) => import(pathToFileURL(join(root, p)).href)
const { runAgent } = await load('src/core/agent.ts')
const { readChatFile } = await load('src/core/chatFiles.ts')
const { fresh } = await load('src/core/state.ts')
const { buildPhone } = await load('server/phone.ts')
const { issueInvite } = await load('server/access.ts')
const { pairPhone } = await load('src/core/relay.ts')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const limit = Number(env.MEW_BENCH_LIMIT)
const base = env.MEWPA_API_BASE,
  model = env.MEWPA_MODEL,
  key = env.MEWPA_API_KEY
const destination = env.MEW_BENCH_DIR
const normalize = (s) =>
  s
    .normalize('NFKC')
    .trim()
    .replace(/[\s*¥￥元,]/g, '')
    .replace(/[。.!！]$/, '')
    .replace(/^[\x60"']+|[\x60"']+$/g, '')
    .toLowerCase()
const matches = (answer, expected) => {
  const a = normalize(answer).split('|'),
    b = normalize(expected).split('|')
  return (
    a.length === b.length &&
    a.every(
      (value, i) =>
        value === b[i] ||
        (/^\d+\.\d{2}$/.test(b[i]) && /^\d+(\.\d{1,2})?$/.test(value) && Number(value) === Number(b[i])),
    )
  )
}
const jobs = []
for (const g of await cases(extended)) {
  if (selected.size && !selected.has(g.id)) continue
  const files = await Promise.all(g.files.map((f) => readChatFile(f)))
  if (
    g.id === 'wx' &&
    (files[0].statement?.rows.length !== 650 || files[0].text.match(/WX-\d{4}/g)?.length !== 651)
  )
    throw Error('模拟账单解析失败')
  jobs.push({ ...g, files })
  console.log(
    g.id,
    g.kind,
    g.questions.length,
    files.map((f) => f.text.length),
    g.questions.map((q) => q[1]).join(' '),
  )
}
if (!live) process.exit(0)
if (
  !key ||
  !base?.startsWith('https://') ||
  !model ||
  !destination ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  limit > 170
)
  throw Error('未设置安全的评测参数')
const dir = join(destination, variant)
mkdirSync(dir, { recursive: true })
const file = join(dir, 'results.json')
if (existsSync(file)) throw Error('结果已存在，拒绝覆盖')
const rows = []
const store = () =>
  writeFileSync(file, JSON.stringify({ version, model, variant, limit, requests, rows }, null, 2))
let requests = 0
const origin = 'https://deng-jiehui.github.io'
const invite = issueInvite()
let current
const app = buildPhone({
  invite,
  origins: [origin],
  upstream: base,
  apiKey: key,
  model,
  expiresAt: null,
  vision: true,
  fileTools: variant === 'new',
  fetcher: async (url, init) => {
    if (![base + '/responses', base + '/chat/completions'].includes(url) || requests >= limit)
      throw Error('超出允许的调用范围')
    const owner = current
    const body = JSON.parse(init.body)
    const call = {
      id: ++requests,
      api: url.slice(base.length),
      bytes: Buffer.byteLength(init.body),
      images: (init.body.match(/data:image\/jpeg/g) || []).length,
    }
    owner.calls.push(call)
    store()
    if (body.stream && url.endsWith('/chat/completions')) body.stream_options = { include_usage: true }
    const start = Date.now()
    try {
      const response = await fetch(url, { ...init, body: JSON.stringify(body) })
      call.http = response.status
      const data = await response.text()
      if (response.ok) {
        const events = data.trimStart().startsWith('{')
          ? [JSON.parse(data)]
          : data
              .split(/\r?\n/)
              .filter((s) => /^data:\s*\{/.test(s))
              .map((l) => JSON.parse(l.slice(5)))
        const end = events.findLast((e) => e.response?.usage || e.usage)
        const usage = end?.response?.usage ?? end?.usage
        if (usage) {
          call.input = usage.prompt_tokens ?? usage.input_tokens
          call.output = usage.completion_tokens ?? usage.output_tokens
          call.cached =
            usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ?? 0
        }
        const completed = events.find((e) => e.type === 'response.completed')?.response
        if (completed)
          call.actions = completed.output
            ?.filter((o) => o.type === 'function_call')
            .map((x) => ({ name: x.name, args: x.arguments.slice(0, 500) }))
      }
      return new Response(data, {
        status: response.status,
        headers: { 'content-type': response.headers.get('content-type') || 'application/json' },
      })
    } catch (e) {
      call.error = e.cause?.code ?? e.name
      throw e
    } finally {
      call.ms = Date.now() - start
      store()
    }
  },
})
const network = async (url, init) => {
  const response = await app.inject({
    method: 'POST',
    url: new URL(url).pathname,
    headers: { origin, 'content-type': 'application/json' },
    payload: String(init.body),
  })
  return new Response(response.body, { status: response.statusCode })
}
try {
  const relay = await pairPhone({ endpoint: 'https://file-test.tunnelmole.net/v1', invite }, network)
  if (!!relay.fileTools !== (variant === 'new')) throw Error('电脑服务能力协商失败')
  for (const g of jobs) {
    const v = fresh()
    let attachment
    for (const [i, [question, expected]] of g.questions.entries()) {
      if (requests >= limit) throw Error('到达评测上限')
      const start = Date.now()
      current = { id: g.id + '-' + (i + 1), kind: g.kind, question, expected, calls: [], consent: 0 }
      rows.push(current)
      try {
        const response = await runAgent(v, question, {
          relay,
          chat: g.id,
          attachment,
          files: !i && g.files.length ? g.files : undefined,
          pictures: !i ? g.pictures : undefined,
          voiceInput: !!(g.audio && !i),
          audioFile: !!(g.audio && !i),
          confirmLedger: async () => {
            current.consent++
            return g.summary ? true : 'full'
          },
          onText: () => {},
          ledgerState: async () => {
            throw Error('不允许读取月簿')
          },
        })
        if (response.attachment) attachment = response.attachment
        current.method = response.turn.trace.method
        current.tools = response.turn.trace.fileTools
        current.answer = response.turn.answer.replaceAll(key, '[已隐藏]').slice(0, 1200)
        current.correct = matches(response.turn.answer, expected)
      } catch (e) {
        current.error = e.name
        current.correct = false
      }
      current.ms = Date.now() - start
      for (const k of ['input', 'output', 'cached', 'bytes'])
        current[k] = current.calls.reduce((n, c) => n + (c[k] ?? 0), 0)
      current.measured =
        current.calls.length > 0 && current.calls.every((c) => c.input != null && c.output != null)
      console.log(
        variant,
        current.id,
        current.correct,
        current.calls.length,
        current.input,
        current.output,
        current.cached,
        current.answer?.slice(0, 90),
        current.tools?.map((t) => t.name),
      )
      store()
    }
  }
  console.log(
    '完成',
    variant,
    '请求',
    requests,
    '题数',
    rows.length,
    '正确',
    rows.filter((x) => x.correct).length,
    '计量完整',
    rows.filter((x) => x.measured).length,
  )
} finally {
  await app.close()
}
