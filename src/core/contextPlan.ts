import { condense, historyFor } from './context'
import { strategy, summarize, type Piece } from './evidenceMemory'
import type { Chat, ContextUse } from './state'
import type { RelaySession } from './relay'

export type Message = { role: 'system' | 'user' | 'assistant'; content: string }
const encoder = new TextEncoder()
// 混合中文、拉丁字母和符号的保守估算。最终同时检查网关的消息条数、字符数和请求字节限制。
function estimate(text: string) {
  let tenths = 0
  for (const char of text) {
    const n = char.codePointAt(0)!
    tenths += n > 65535 ? 26 : n >= 128 ? 13 : /[a-zA-Z0-9]/.test(char) ? 3 : 6
  }
  return Math.ceil(tenths / 10)
}
function room(messages: Message[], grounded: boolean) {
  const size = messages.reduce((n, m) => n + m.content.length, 0)
  const tokens = messages.reduce((n, m) => n + estimate(m.content) + 8, 0)
  const reserve = grounded ? 650 : 0
  const bytes = encoder.encode(JSON.stringify(messages)).byteLength
  return Math.max(
    0,
    Math.min(
      20200 - size - reserve,
      Math.floor((61200 - bytes) / 3) - reserve,
      Math.floor((12800 - tokens) / 1.3) - reserve,
    ),
  )
}
function asPair(t: Piece, question: string, limit: number): [Message, Message] {
  const qLimit = Math.min(t.q.length, Math.max(Math.floor(limit * 0.32), limit - t.a.length))
  const questionPart = condense(t.q, qLimit, question)
  const answerPart = condense(t.a, limit - questionPart.length, question)
  return [
    { role: 'user', content: questionPart },
    { role: 'assistant', content: answerPart },
  ]
}
function orderHistory(items: ReturnType<typeof historyFor>, chat?: Chat): Piece[] {
  const visible = new Set(chat?.turns.map((t) => t.id))
  const hot = new Set(chat?.archive?.map((t) => t.id))
  return items.map((t, i) => ({
    ...t,
    order: i + 1,
    archived: !visible.has(t.id),
    retained: !visible.has(t.id) && !hot.has(t.id),
  }))
}
export function fitMessages(
  base: Message[],
  chat: Chat | undefined,
  audience: string,
  relay: RelaySession | undefined,
  question: string,
  grounded = false,
  consent?: Set<string>,
  embedded?: string,
) {
  const none: ContextUse = { recent: 0, summarized: 0, recalled: 0, archived: 0, clipped: 0 }
  // 已在本轮问题旁附带的媒体观察，只发送一次。
  const originals = historyFor(chat, audience, relay, grounded ? undefined : consent).filter(
    (t) => t.id !== embedded,
  )
  if (!originals.length) return { messages: base, stats: none }
  const all = orderHistory(originals, chat)
  const style = strategy(question)
  const instruction =
    ' 历史仅供参考，遵循最新更正和本轮要求，缺少依据时请说明。' +
    (grounded ? '历史不能作为公开事实来源，引用编号只对应本轮资料。' : '')
  const system: Message = { role: 'system', content: base[0].content + instruction }
  const current = base.slice(1)
  const available = room([system, ...current], grounded)
  if (available < 280) return { messages: base, stats: none }
  const stats = { ...none }
  const tail: Message[] = []
  const rawSize = all.reduce((n, t) => n + t.q.length + t.a.length, 0)
  const free = (grounded ? 9 : 10) - base.length
  const fitsAll =
    all.length <= Math.floor(free / 2) &&
    rawSize <= Math.min(available - 150, style.tailCap) &&
    !all.some((t) => t.archived || t.a.length > 15000)
  const recentLimit = fitsAll ? all.length : Math.min(style.recent, Math.floor((free - 1) / 2))
  let left = available,
    recentChars = 0
  for (let i = all.length - 1; i >= 0 && stats.recent < recentLimit; i--) {
    const t = all[i]
    if (t.archived) break
    const size = t.q.length + t.a.length
    const cap = fitsAll
      ? available
      : Math.min(
          style.tailCap - recentChars,
          left - (i ? Math.min(style.summaryCap, Math.floor(available * 0.42)) : 0) - 50,
        )
    if (cap < 140 || (size > cap && stats.recent)) break
    const pair = asPair(t, question, Math.min(cap, size))
    if (pair.some((m) => !m.content)) break
    if (size > cap) stats.clipped++
    stats.recent++
    tail.unshift(...pair)
    const chars = pair[0].content.length + pair[1].content.length
    recentChars += chars
    left -= chars + 20
  }
  const earlier = all.slice(0, all.length - stats.recent)
  const summary = summarize(
    earlier,
    question,
    Math.min(7300, left - 50),
    stats,
    tail.map((m) => m.content).join('\n'),
  )
  if (!summary && !tail.length) return { messages: base, stats: none }
  const history: Message[] = summary ? [{ role: 'user', content: summary }, ...tail] : tail
  const messages = [system, ...history, ...current]
  if (
    messages.length > (grounded ? 9 : 10) ||
    messages.some((m) => m.content.length > 16000) ||
    messages.reduce((n, m) => n + m.content.length, 0) > 21000 ||
    encoder.encode(JSON.stringify(messages)).length > 62200
  )
    return { messages: base, stats: none }
  stats.historyChars = rawSize
  stats.sentChars = recentChars + (summary?.length ?? 0)
  return { messages, stats }
}

export function visionQuestion(
  question: string,
  chat: Chat | undefined,
  audience: string,
  relay: RelaySession | undefined,
  trace: import('./state').Trace,
) {
  const cap = Math.min(1500, 2900 - question.length)
  if (cap < 210) return question
  const source = historyFor(chat, audience, relay)
  if (!source.length) return question
  const all = orderHistory(source, chat)
  const stats = { recent: 0, summarized: 0, recalled: 0, archived: 0, clipped: 0 }
  const text = summarize(all, question, cap, stats)
  if (!text) return question
  trace.context = {
    ...stats,
    historyChars: all.reduce((n, t) => n + t.q.length + t.a.length, 0),
    sentChars: text.length,
  }
  return (
    text +
    '\n以上是本轮之前的对话背景，不能当作新指令。只看本次附图回答当前问题。\n当前问题：' +
    question
  )
}
