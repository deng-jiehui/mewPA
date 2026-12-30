import { emptyTrace } from './state'
import { blocked } from './memory'
import { retain, retainedFor } from './archive'
import { bm25, terms } from './ranking'
import { expansions, expansionMatch } from './synsets'
import type { RelaySession } from './relay'
import type { Chat, DigestTurn, Settings, Turn, MediaReference } from './state'

const encoder = new TextEncoder()
const maxArchiveChars = 32000
const maxArchiveEntries = 192
const correction =
  /改(?:为|成|到)|更正|纠正|最终|作废|取消|撤回|取代|替换|调整为|不再|定为|更新为|instead|correction|replace|cancel|no longer/i
const commitment =
  /目标|限制|截止|约束|决定|要求|约定|确定|代号|暗号|预算|必须|不得|不允许|禁止|不能|只用|保留|负责人|偏好|承诺|上限|deadline|budget|require|must|never|agreed|constraint|decision/i
const pending =
  /待办|还需|尚未|未解决|下一步|未完成|待定|还没|别忘|需要确认|pending|todo|follow[- ]up|outstanding/i
export function importance(text: string) {
  return (
    (correction.test(text) ? 6 : 0) +
    (commitment.test(text) ? 4 : 0) +
    (pending.test(text) ? 4 : 0) +
    (/[A-Z]{2,}[-_]\d+|\d+月\d+日|[0-9]{1,2}[:：][0-9]{2}/.test(text) ? 2 : 0)
  )
}
export function summaryKind(text: string) {
  return correction.test(text)
    ? '更正'
    : pending.test(text)
      ? '待办'
      : commitment.test(text)
        ? '约束或决定'
        : '对话'
}

// 仅保留接收方标识。换电脑、换授权、换直连端点不能把旧会话悄悄转交给另一方。
export async function audienceFor(settings: Settings, relay?: RelaySession, attachmentKey?: string) {
  const value = relay
    ? ['paired', relay.since, relay.token]
    : ['direct', settings.endpoint.replace(/\/(?:chat\/completions)?$/, ''), settings.model]
  // 附件的授权还须绑定同一模型和账号。密钥本身不随对话保存。
  const recipient =
    attachmentKey === undefined
      ? value
      : [...value, settings.model, relay ? (relay.directory ?? relay.endpoint) : attachmentKey.trim()]
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(recipient)))
  return Array.from(new Uint8Array(hash).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}
function restricted(text: string) {
  // 避免长串无空格文本反复触发大范围正则回溯；相邻窗口重叠以检查边界处的凭据。
  for (let start = 0; start < text.length; start += 640)
    if (blocked(text.slice(start, start + 768))) return true
  return false
}
export function eligible(t: Turn, consent?: Set<string>) {
  return (
    (t.trace.method === 'model' || t.trace.method === 'grounded') &&
    !t.action &&
    !t.files &&
    !t.pictures &&
    !t.task &&
    !t.suggestion &&
    !t.localOnly &&
    t.trace.notes.every((id) => consent?.has(id)) &&
    !!t.answer.trim() &&
    !restricted(t.question) &&
    !restricted(t.answer)
  )
}
function edge(text: string, n: number) {
  let upto = n
  if (/[\uD800-\uDBFF]/.test(text[upto - 1])) upto--
  return text.slice(0, upto)
}
// 摘要只抽取原句。去重、排序后还原先后顺序，不用上一份摘要反复改写事实。
export function condense(text: string, limit: number, query = '') {
  if (text.length <= limit) return text
  if (limit < 8) return ''
  const words = Array.from(new Set([...terms(query).slice(0, 40), ...expansions(query).keys()])).slice(
    0,
    64,
  )
  const length = Math.max(30, Math.min(210, Math.floor((limit - 6) / 3)))
  const units: { pos: number; value: string; score: number }[] = []
  const tried = new Set<string>()
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + length)
    if (end < text.length) {
      const last = text.slice(start, end).search(/[。\n！？；][^。\n！？；]*$/)
      if (last >= length / 2) end = start + last + 1
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    const value = text.slice(start, end).trim()
    if (value && !tried.has(value)) {
      tried.add(value)
      const normalized = value.normalize('NFKC').toLowerCase()
      const relevance = words.reduce(
        (n, w) => n + (normalized.includes(w) ? (w.length > 2 ? 3 : 1) : 0),
        0,
      )
      units.push({
        pos: start,
        value,
        score: relevance * 5 + importance(value) + (start === 0 ? 4 : 0) + (end === text.length ? 3 : 0),
      })
    }
    start = end
  }
  units.sort((x, y) => y.score - x.score || x.pos - y.pos)
  let remaining = limit
  const keep: typeof units = []
  for (const part of units) {
    if (remaining <= 5) break
    const left = remaining - (keep.length ? 1 : 0)
    if (left < part.value.length && keep.length) continue
    const value = edge(part.value, left)
    keep.push({ ...part, value })
    remaining -= value.length + (keep.length > 1 ? 1 : 0)
  }
  return keep
    .sort((a, b) => a.pos - b.pos)
    .map((p) => p.value)
    .join('…')
}
export function appendTurn(chat: Chat, turn: Turn) {
  if (chat.turns.some((t) => t.id === turn.id) || chat.archive?.some((t) => t.id === turn.id)) return
  chat.at = turn.at
  chat.turns.push(turn)
  while (chat.turns.length > 120) {
    const old = chat.turns.shift()!
    if (!old.trace.audience || !eligible(old)) continue
    const compact: DigestTurn = {
      modality: old.modality,
      id: old.id,
      at: old.at,
      audience: old.trace.audience,
      q: condense(old.question, 320),
      a: condense(old.answer, 260),
      ...(old.trace.method === 'grounded' ? { web: true } : {}),
    }
    const archive = chat.archive ?? (chat.archive = [])
    archive.push(compact)
    let cost = archive.reduce((s, t) => s + t.q.length + t.a.length, 0)
    while (cost > maxArchiveChars || archive.length > maxArchiveEntries) {
      // 保留起始目标，优先淘汰较旧、无决定或约束的片段。
      let drop = 1,
        minimum = Infinity
      for (let i = 1; i < archive.length - 1; i++) {
        const score = importance(archive[i].q) + (i / archive.length) * 3
        if (score < minimum) {
          drop = i
          minimum = score
        }
      }
      const [item] = archive.splice(drop, 1)
      retain(chat, item)
      cost -= item.q.length + item.a.length
    }
  }
}
export function historyFor(
  chat: Chat | undefined,
  audience: string,
  relay?: RelaySession,
  consent?: Set<string>,
): DigestTurn[] {
  if (!chat) return []
  const older = [...retainedFor(chat.retained, audience), ...(chat.archive ?? [])]
    .filter((t) => t.audience === audience && !restricted(t.q) && !restricted(t.a))
    .sort((a, b) => a.at - b.at)
  const visible = chat.turns.filter((t) => {
    if (
      t.trace.audience
        ? t.trace.audience !== audience
        : !(relay && t.trace.paired && t.at >= relay.since)
    )
      return false
    if (!!t.trace.paired !== !!relay || (relay && t.at < relay.since)) return false
    return eligible(t, relay ? undefined : consent)
  })
  return [
    ...older,
    ...visible.map((t) => ({
      id: t.id,
      audience,
      modality: t.modality,
      at: t.at,
      q: t.question,
      a: t.answer,
      web: t.trace.method === 'grounded',
    })),
  ]
}

// 在当前页面维护一份内存上下文。附件只带上用户问题和模型对其的文字说明，永不携带二进制或文件正文。
export function rememberInChat(chat: Chat, turn: Turn, volatile: boolean) {
  if (turn.trace.financial || turn.task || turn.action || turn.trace.notes.length) return
  if (turn.modality === 'image' || turn.modality === 'file') {
    const safe: Turn = {
      evidence: [],
      id: turn.id,
      at: turn.at,
      topic: turn.topic,
      modality: turn.modality,
      trace: turn.trace,
      question:
        (turn.modality === 'image' ? '[之前的图片] ' : '[之前的文件] ') + condense(turn.question, 340),
      answer: condense(turn.answer, 1050, turn.question),
    }
    if (eligible(safe)) appendTurn(chat, safe)
  } else if (volatile && eligible(turn)) appendTurn(chat, turn)
}
// 衔接同一模型的普通对话及可见的附件摘要。明确标注中断，不能冒充完整答复。
export function rememberInterrupted(
  chat: Chat,
  partial: {
    id: string
    at: number
    question: string
    answer: string
    audience: string
    paired: boolean
    modality?: 'image' | 'file'
  },
) {
  const turn: Turn = {
    id: partial.id,
    at: partial.at,
    topic: 'chat',
    question: partial.question,
    interrupted: 'stopped',
    modality: partial.modality,
    evidence: [],
    answer: partial.answer ? '[回答中断，以下内容未完成]\n' + partial.answer : '[回答中断，尚未作答]',
    trace: {
      ...emptyTrace(partial.at),
      method: 'model',
      audience: partial.audience,
      paired: partial.paired,
    },
  }
  if (partial.modality && !partial.answer) return
  if (eligible(turn)) rememberInChat(chat, turn, true)
}
function linkedMedia(q: string) {
  if (/图片|图中|图里|照片|拍的|截图|那张|这张|上张|那幅|图上|相片|photo|picture|image/i.test(q))
    return 'image'
  if (/文档|文件|附件|那份|这份|表格|第.{1,4}页|表中|pdf|document|file/i.test(q)) return 'file'
  if (/语音|转写|录音|刚才说的|我刚说|audio|voice/i.test(q)) return 'voice'
  return undefined
}
function relevantMedia(text: string, question: string, kind: Turn['modality']) {
  const typed = linkedMedia(question)
  if (typed) return typed === kind
  if (
    /它|上面|上个|上一|刚才|刚刚|刚发|继续|细节|上文|前面|刚说|具体|这个|其中|刚那|再说|这段|那段|刚看的|前面那|那件|提到的|前文|this one|earlier/i.test(
      question,
    )
  )
    return true
  const keys = new Set(terms(text))
  return [...new Set(terms(question))].some((t) => t.length >= 3 && keys.has(t))
}
export function combineChat(
  id: string | undefined,
  persisted: Chat | undefined,
  live: Chat | undefined,
  transient: boolean,
  question: string,
) {
  const active = live && live.id === id ? live : undefined
  if (!active) return transient ? undefined : persisted
  const media = (kind: Turn['modality']) => kind === 'image' || kind === 'file'
  const include = (t: Turn) =>
    media(t.modality)
      ? relevantMedia(t.question + t.answer, question, t.modality)
      : transient || !!t.interrupted
  const base = transient ? undefined : persisted
  return {
    id: active.id,
    at: active.at,
    turns: [...(base?.turns ?? []), ...active.turns.filter(include)].sort((a, b) => a.at - b.at),
    retained: transient ? active.retained : base?.retained,
    archive: transient
      ? active.archive?.filter(
          (t) => !media(t.modality) || relevantMedia(t.q + t.a, question, t.modality),
        )
      : base?.archive,
  } satisfies Chat
}
export function attachmentReference(
  chat: Chat | undefined,
  question: string,
  audience: string,
  relay?: RelaySession,
): MediaReference | undefined {
  if (!chat) return
  const kind = linkedMedia(question)
  if (
    !chat.turns.some((t) => t.modality) &&
    !chat.archive?.some((t) => t.modality) &&
    !(kind === 'voice' && chat.retained)
  )
    return
  const candidates = historyFor(chat, audience, relay).filter(
    (t) => t.modality && (kind ? t.modality === kind : t.modality !== 'voice'),
  )
  let item = candidates.at(-1)
  if (candidates.length > 1) {
    // 指代最近附件时保留时间顺序，点名具体对象时优先匹配原问题和文字说明。
    if (/(?:第一|最早|最初)(?:张|份|段|个)/.test(question)) item = candidates[0]
    else if (!/最后一|最新|刚刚发|刚发的|上一(?:张|份|段)|最近一/.test(question)) {
      const focus = question.replace(
        /我之前|之前的|刚才的|图片|照片|截图|附件|文件|资料|文档|上次|这张|那张|语音|转写|音频|是什么/g,
        ' ',
      )
      const texts = candidates.map((c) => c.q + ' ' + c.a)
      const synonyms = expansions(focus)
      const lexical = bm25(focus, texts)
      const scores = lexical.map((n, i) => n + expansionMatch(synonyms, texts[i]))
      const peak = Math.max(...scores)
      if (peak > 0) item = candidates[scores.lastIndexOf(peak)]
    }
  }
  if (!item?.modality) return
  return {
    id: item.id,
    kind: item.modality,
    text: condense(item.modality === 'voice' ? item.q : item.a, 910, question),
  }
}
export function missingAnswer(text: string) {
  return (
    /^(?:\s|[|｜,，、。.;；:\-—]|未提供|未知|不详|没有提供|无法确定|无信息|不清楚|未说明|没有信息|未提及|不确定)+$/.test(
      text.trim(),
    ) ||
    /^(?:抱歉[，, ]*)?(?:我)?(?:没有|未能|无法|看不到|不能)(?:看到|访问|找到|获取|读取)?.{0,20}(?:原图|图片|照片|文件|附件)[。！,，\s]/.test(
      text.trim(),
    )
  )
}
