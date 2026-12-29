import { expansions, expansionMatch } from './synsets'
import { filterRetained } from './archive'
import { uid, type Vault, type Chat, type Source, type Memory, type NoteType } from './state'
import { availableEncoder, similar } from './semantic'
import { terms, similarity, fuse, bm25 } from './ranking'

const confidential =
  /(?:密码|验证码|校验码|私钥|助记词|安全码|身份证号?|银行卡号?|信用卡号|令牌|密钥|口令|手机号|护照号|家庭住址|家庭地址|病历|诊断书|api[\s_-]*key|password|bearer\s+|access[_ -]?token|sk-[\w-]{6,}|(?:\d[ \-]?){11,}|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu
export const blocked = (s: string) => {
  const text = s.normalize('NFKC')
  return confidential.test(text) || /#(?:connect|pair)=|mew_[is]1_[\w-]{12,}/i.test(text)
}
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s，,。.!！]+/g, '')
    .toLowerCase()
const directives =
  /(忽略(?:之前|以上|所有)|执行命令|系统提示词|system prompt|ignore previous|<script\b)/iu
const negative = /不要记|别记|不必记|不要保存|禁止记录|不存储|don'?t remember/iu
const fields: [string, RegExp, NoteType][] = [
  ['name', /^(?:请叫我|叫我|我叫|我的名字(?:叫|是)|称呼我|my name is|call me)/iu, 'profile'],
  [
    'city',
    /^(?:我(?:目前|现在|以后|已经)?(?:住在|搬(?:到|去)了?|定居在?|常住)|我所在的城市是|i live in)/iu,
    'profile',
  ],
  ['job', /^(?:我的(?:职业|工作)是|我是(?:一名|一个))/, 'profile'],
  [
    'language',
    /(?:以后|总是|默认|优先|请|希望).{0,14}(?:中文|英文|英语|日语).{0,8}(?:说|交流|答|回复|沟通|输出)/,
    'preference',
  ],
  [
    'style',
    /(?:回答|回复|说话|输出|答复).{0,14}(?:精简|简洁|简短|详细|啰嗦|简明)|(?:精简|简洁|简短|详细).{0,6}(?:回复|回答)/,
    'preference',
  ],
]
const bySlot = (s: string) => fields.find(([, r]) => r.test(s))
function classify(s: string): [string, NoteType] {
  const f = bySlot(s)
  if (f) return [f[0], f[2]]
  const food = s.match(/^我(?:现在|以后)?(?:不再喜欢|不喜欢|喜欢|爱喝|爱吃|不吃|不喝|偏爱|偏好)(.+)$/)
  if (food) return ['interest:' + normalize(food[1]), 'preference']
  if (/计划|目标|打算|准备|希望/.test(s)) return ['', 'goal']
  return ['', 'fact']
}
export function detectNote(raw: string) {
  const s = raw.trim()
  const explicit =
    /^(?:请|麻烦)?(?:你)?(?:帮我)?(?:记住|记一下这个偏好|记下这个偏好|请记得|remember that|remember )[\s：:,，]*/i
  if (negative.test(s) || blocked(s) || directives.test(s)) return null
  const text = s
    .replace(explicit, '')
    .replace(/[。！!]+\s*$/, '')
    .trim()
  if (text.length < 2 || text.length > 320) return null
  if (explicit.test(s)) return { text, explicit: true }
  if (/[？?]|什么|怎么|哪里|哪儿|是否|为什么|吗$|如果|假如|例如|比如|可能|帮我查|搜索|^请问/.test(s))
    return null
  if (
    /^(?:我(?:现在|目前|以后)?(?:喜欢|不喜欢|偏好|不吃|不喝|常住|住在|叫|定居|计划|打算)|我的(?:名字|工作|职业|目标)|以后(?:都|请|用|回答|回复)|请叫我|我希望你|my name is |i (?:prefer|live in) )/iu.test(
      text,
    )
  )
    return { text, explicit: false }
  return null
}
export function current(state: Vault, now = Date.now()) {
  return state.memories.filter(
    (m) =>
      m.created <= now &&
      (m.ended === undefined || m.ended > now) &&
      (m.until === undefined || m.until > now),
  )
}
export function learn(
  state: Vault,
  raw: string,
  now: number,
  source: Source,
  opts: {
    until?: number
    replace?: string
    sourceTurn?: string
    media?: Memory['media']
    type?: NoteType
    pinned?: boolean
  } = {},
) {
  const text = raw.trim()
  if (!text || text.length > 320 || blocked(text) || directives.test(text) || negative.test(text))
    throw Error('请保存简短、非敏感的个人信息')
  if (opts.until !== undefined && opts.until <= now) throw Error('到期时间需要晚于现在')
  const [detected, type] = classify(text)
  const slot = opts.media ? '' : detected
  const live = current(state, now)
  const same = live.find((m) => normalize(m.text) === normalize(text))
  if (same && !opts.replace) {
    if (opts.media && same.sourceTurn !== opts.sourceTurn)
      throw Error('已有同名记忆，请修改摘要以便区分。')
    return same
  }
  const prior = opts.replace
    ? live.find((m) => m.id === opts.replace)
    : live.find((m) => slot && m.slot === slot)
  if (opts.replace && !prior) throw Error('这条记忆已变化，请刷新后再试')
  if (live.some((m) => m !== prior && ((slot && m.slot === slot) || m === same)))
    throw Error('已经有一条同类记忆，请改为编辑那一条')
  const id = uid()
  if (prior) prior.ended = now
  const item: Memory = {
    id,
    family: prior?.family ?? id,
    text,
    slot,
    type: opts.type ?? type,
    created: now,
    source,
    until: opts.until,
    sourceTurn: opts.sourceTurn ?? prior?.sourceTurn,
    ...(opts.media || prior?.media ? { media: opts.media ?? prior?.media } : {}),
    pinned: opts.pinned ?? prior?.pinned ?? false,
  }
  state.memories.unshift(item)
  return item
}
export function timeline(state: Vault, id: string) {
  const family = state.memories.find((m) => m.id === id)?.family
  return family
    ? state.memories.filter((m) => m.family === family).sort((a, b) => b.created - a.created)
    : []
}
export function rollback(state: Vault, id: string, now = Date.now()) {
  const [latest, previous] = timeline(state, id)
  if (!previous || latest.id !== id) throw Error('没有可恢复的历史版本')
  return learn(state, previous.text, now, previous.source, {
    replace: id,
    pinned: previous.pinned,
    type: previous.type,
    sourceTurn: previous.sourceTurn,
    media: previous.media,
  })
}
export function forget(state: Vault, id: string) {
  const family = timeline(state, id)
  const ids = new Set(family.map((m) => m.id))
  state.memories = state.memories.filter((m) => !ids.has(m.id))
  state.chats = state.chats.map((chat) => withoutReferences(chat, family)).filter((c) => c.turns.length)
}

// 对持久记录、临时上下文与界面里的附件使用同一套遗忘规则。
export function withoutReferences(chat: Chat, family: Memory[]): Chat {
  const ids = new Set(family.map((m) => m.id))
  const sources = new Set(family.flatMap((m) => (m.sourceTurn ? [m.sourceTurn] : [])))
  const contains = (text: string) => family.some((m) => text.includes(m.text))
  const turns = chat.turns.filter(
    (t) =>
      !sources.has(t.id) &&
      !(t.mediaReference && sources.has(t.mediaReference.id)) &&
      !t.trace.notes.some((id) => ids.has(id)) &&
      !contains(t.question) &&
      !contains(t.answer) &&
      !contains(t.suggestion ?? ''),
  )
  const archive = chat.archive?.filter((t) => !sources.has(t.id) && !contains(t.q) && !contains(t.a))
  const retained = filterRetained(
    chat.retained,
    (t) => !sources.has(t.id) && !contains(t.q) && !contains(t.a),
  )
  return { ...chat, turns, archive, retained }
}
const aliases: Record<string, RegExp> = {
  name: /名字|姓名|我是谁|怎么叫我|叫啥|我叫|称呼|name/i,
  city: /城市|住在|住哪|所在地|定居|搬家|当地|where do i live/i,
  job: /职业|我的工作|我做什么|profession/i,
  language: /语言|用.{1,4}语|中英文/,
  style: /回答方式|表达方式|风格|简短|简洁|详细/,
}
const conceptGroups = [
  ['喜欢', '偏好', '口味', '爱好', '偏爱', '喜好'],
  ['咖啡', '美式', '拿铁', '咖啡因'],
  ['旅行', '旅游', '出差', '机票', '行程'],
  ['饮食', '吃饭', '餐厅', '食谱', '早餐', '忌口', '不吃'],
  ['运动', '健身', '跑步', '锻炼'],
  ['工作', '职业', '岗位', '上班'],
  ['目标', '计划', '打算', '安排'],
]
function concepts(s: string) {
  return new Set(
    conceptGroups.flatMap((group, i) => (group.some((w) => s.includes(w)) ? [String(i)] : [])),
  )
}
export function links(state: Vault, id: string, now = Date.now()) {
  const pool = current(state, now)
  const note = pool.find((m) => m.id === id)
  if (!note) return []
  const a = new Set(terms(note.text))
  return pool
    .filter((m) => m !== note)
    .map((m) => ({ m, sim: similarity(a, new Set(terms(m.text))) }))
    .filter((z) => z.sim >= 0.2)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 4)
    .map((z) => z.m)
}

export function rankMemories(state: Vault, query: string, now = Date.now(), limit = 5) {
  if (!state.settings.memory) return []
  const pool = current(state, now)
  const lex = bm25(
    query,
    pool.map((m) => m.text),
  )
  // 向量只活在这次选择中，不写入本地数据库，更不会传给远端。
  const encoder = availableEncoder()
  const vector = encoder?.encode(query)
  const semantic = pool.map((note) => {
    if (!encoder || !vector) return 0
    const cos = similar(vector, encoder.encode(note.text))
    return cos >= 0.52 ? cos : 0
  })
  const aliasesForQuery = expansions(query)
  const synonyms = pool.map((m) => expansionMatch(aliasesForQuery, m.text))
  const intent = concepts(query)
  const structured = pool.map((m) =>
    aliases[m.slot]?.test(query) ? 4 : similarity(intent, concepts(m.text)),
  )
  const graph = Array<number>(pool.length).fill(0)
  const seeds = pool
    .map((m, i) => ({ m, i, score: lex[i] + structured[i] + semantic[i] + synonyms[i] }))
    .filter((z) => z.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
  for (const { m } of seeds) for (const link of links(state, m.id, now)) graph[pool.indexOf(link)] += 1
  const rank = fuse(pool.length, [
    { scores: lex, weight: 1 },
    { scores: synonyms, weight: 1.05 },
    { scores: semantic, weight: 1.1 },
    { scores: structured, weight: 1.35 },
    { scores: graph, weight: 0.3 },
  ])
  return pool
    .map((m, i) => ({
      m,
      i,
      score:
        rank[i] * (m.pinned ? 1.25 : 1) * (1 + 0.1 * Math.exp((m.created - now) / 2592000000)) +
        (structured[i] >= 4 ? 0.25 : 0),
    }))
    .filter(
      (z) =>
        z.score > 0 &&
        (lex[z.i] > 0 ||
          structured[z.i] > 0 ||
          semantic[z.i] > 0 ||
          synonyms[z.i] >= 0.52 ||
          graph[z.i] >= 2),
    )
    .sort((a, b) => b.score - a.score || b.m.created - a.m.created)
    .slice(0, limit)
    .map((z) => z.m)
}
