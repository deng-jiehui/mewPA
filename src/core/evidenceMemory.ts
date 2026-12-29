import { coverageGap } from './coverage'
import { availableEncoder, similar, type LocalEncoder } from './semantic'
import { terms, bm25, fuse } from './ranking'
import { contentWord, expansions, expansionMatch } from './synsets'
import { condense, importance, summaryKind } from './context'
import type { DigestTurn, ContextUse } from './state'

export type Piece = DigestTurn & { order: number; archived: boolean; retained?: boolean }
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : undefined
const ids = /[a-z][a-z0-9_]*[-_]\d[\w-]*|[a-z]{2,}\d{2,}/gi
const temporal =
  /先后|之前|改了|原来|起初|最初|当前|更正|最终|更新|第.{1,5}次|现在|后来|先前|对调|变化|顺序|分别|when|before|after|chronolog/i
const whole =
  /回顾|全文|逐字|完整复述|所有(?:要求|细节|条件|限制|约束)|总结|脉络|梳理|复盘|归纳|概述|复述|总结一下|summari[sz]e|overview/i
const relation =
  /分别|对应|依次|各自|多次|哪个|最终|负责人|按顺序|以及|两(?:个|支)|联系|沿用|决定|关联|互换|对调|respectively|compare/i
const followup =
  /^(?:继续|再来|接着|呢|还有呢|那呢|接下来|照旧|同上|接着说|再说说|然后呢|go on|continue)[。？?！!\s]*$/i
const linked =
  /^(?:然后|那|后来|其中|刚才|继续|改成|把它|前面|这(?:项|两|个|条|件|张|份|段)|它|他们|换成|补充|另外|双方|最后|再把|不对|还有|上面|上述)|作废|改为|取代|推翻|对调|不采纳|撤销|上一个|上一轮|为准|只改|仍然|不变/
const factual = [
  [
    /哪里|在哪|哪儿|何处|什么地方|地点|地名|地址|方向|方位|位置|取回|放哪|where|location/i,
    /放在|放到|摆在|交给|搁在|存在|收在|锁在|取件|停在|停靠|存放|寄放|装在|藏在|位于|地点|位置|侧面|旁边|方位|号格|站点|藏于|存于|门口|入口|在.{1,16}(?:路|门|口|街|站|旁|巷|店|亭|桥|室|柜|间|馆|东|西|南|北)/,
  ],
  [
    /哪天|何时|什么时候|日期|时间|几点|哪年|期限|截止|when|date/i,
    /\d{1,4}[年月日点时分:：]|周[一二三四五六日天]|截止|到期|清晨|上午|下午|傍晚|晚上/,
  ],
  [
    /谁|名字|姓|负责人|人选|人名|谁定|who|name/i,
    /由|负责|交给|名叫|名字|姓名|姓|老师|师傅|女士|先生|同事|联系人/,
  ],
  [
    /多少|几[个份张位只箱]|数值|数量|金额|总数|价格|费用|预算|how many|how much/i,
    /[\d一二三四五六七八九十百千万]+(?:元|人|份|箱|张|个|位|本|斤|克|米|只|件|台|次|瓶|套|万)|预算|费用|合计/,
  ],
  [
    /什么颜色|哪种颜色|配色|色彩|底色|主色|色调|color|colour/i,
    /[红蓝绿黄金银青白灰褐紫棕黑粉橙翠黛靛].{0,3}色|颜色|色调|配色|[蓝红紫青绿]底/,
  ],
  [/标识|编号|代码|暗号|代号|编码|编号|标签|code/i, /[a-z]{2,}[-_]?\d{2,}|代号|编码|编号|标识|暗号/i],
] as const

// 只为检索清除格式要求和套话，实际发送的本轮问题保持完整。
function focus(question: string) {
  const parts = question.normalize('NFKC').split(/[。！？!?\n]/)
  const core = parts
    .filter(
      (part, i) =>
        i === 0 ||
        !/^(?:请)?(?:只(?:输出|写|用|根据|依据|给|返回)|按.{0,9}(?:分隔|给出|写出)|未(?:给出|提供|提到)|不(?:要)?(?:加|写|带|用)|字段|用竖线|缺失|如果没有|答案|格式)/.test(
          part.trim(),
        ),
    )
    .join(' ')
  return (core.trim() || question)
    .replace(
      /请问|帮我|能否|请你|本(?:轮|会话|次对话)|根据|依次|告诉我|分别|按顺序|回答|之前的|实际提供|只依据|请只|请给出|哪个|多少|对于|是什么|有几个|是哪些|你知道/g,
      ' ',
    )
    .slice(0, 420)
}

function segments(text: string, cap: number) {
  const set = new Set<string>()
  for (const [id] of text.matchAll(ids)) set.add(id.toLowerCase())
  if (segmenter) {
    for (const s of segmenter.segment(text)) {
      if (s.isWordLike && contentWord(s.segment)) set.add(s.segment.toLowerCase())
      if (set.size >= cap) break
    }
  }
  if (!set.size) for (const w of terms(text)) if (contentWord(w) && set.size < cap) set.add(w)
  return [...set].slice(0, cap)
}

// 对小候选集做词向量的逐词最大相似度聚合。缓存只存在于本次请求。
function lateScore(encoder: LocalEncoder, query: string) {
  const cache = new Map<string, Float32Array>()
  function vector(word: string) {
    let v = cache.get(word)
    if (!v) {
      v = encoder.encode(word)
      cache.set(word, v)
    }
    return v
  }
  const words = segments(query, 12).map(vector)
  return (text: string) => {
    if (!words.length) return 0
    const doc = segments(text, 24).map(vector)
    let sum = 0,
      peak = 0
    for (const term of words) {
      let best = 0
      for (const token of doc) best = Math.max(best, similar(term, token))
      sum += Math.max(0, best - 0.4)
      peak = Math.max(peak, best)
    }
    return (0.6 * sum) / words.length + 0.4 * Math.max(0, peak - 0.48)
  }
}
interface Hit {
  item: Piece
  index: number
  score: number
  priority: number
  lex: number
  alias: number
  near: number
  intent: number
  keys: Set<string>
  novelty: number
  via: number
}
function rank(question: string, source: Piece[]) {
  const query = focus(question),
    groups = expansions(query)
  const aspects = factual.filter(([need]) => need.test(question)).map(([, pattern]) => pattern)
  const model = availableEncoder(),
    vec = model?.encode(query)
  const reduced = source.map((t) => ({
    ...t,
    q: condense(t.q, 360, query),
    a: condense(t.a, 470, query),
  }))
  const texts = reduced.map((t) => t.q + '\n' + t.a)
  const lex = bm25(query, texts)
  const aliases = texts.map((text) => expansionMatch(groups, text))
  const intents = texts.map(
    (text) => aspects.reduce((v, p) => v + Number(p.test(text)), 0) / Math.max(1, aspects.length),
  )
  const freq = new Map<string, number>()
  const keys = texts.map((text) => {
    const all = new Set(terms(text).filter(contentWord))
    for (const key of all) freq.set(key, 1 + (freq.get(key) || 0))
    return all
  })
  const novelty = keys.map((ws) => {
    let n = 0
    for (const w of ws) if (freq.get(w) === 1) n++
    return n / Math.max(6, ws.size)
  })
  const dense = reduced.map((t) =>
    vec && model ? Math.max(0, similar(vec, model.encode(t.q)), similar(vec, model.encode(t.a))) : 0,
  )
  const maximum = Math.max(1, ...lex)
  const fused = fuse(
    source.length,
    [
      { scores: lex, weight: 1.2 },
      { scores: aliases, weight: 1 },
      { scores: dense.map((s) => (s > 0.25 ? s : 0)), weight: 0.75 },
    ],
    12,
  )
  const ranked: Hit[] = reduced.map((item, i) => {
    const priority = importance(item.q)
    const score =
      (lex[i] / maximum) * 2.8 +
      aliases[i] * 2.9 +
      intents[i] * 1.05 +
      novelty[i] * 0.46 +
      fused[i] * 6 +
      Math.max(0, dense[i] - 0.26) * 1.2 +
      Math.min(priority, 8) * 0.038
    return {
      item,
      index: i,
      priority,
      lex: lex[i],
      alias: aliases[i],
      near: dense[i],
      score,
      intent: intents[i],
      keys: keys[i],
      novelty: novelty[i],
      via: 0,
    }
  })
  const order = ranked.slice().sort(byScore)
  if (model) {
    const compare = lateScore(model, query)
    for (const hit of order.slice(0, 40)) hit.score += compare(texts[hit.index]) * 1.8
  }
  // 稀有共现词和标识可串起“项目 → 箱号 → 地点”。限制深度和每次扩展的分支。
  const index = new Map<string, number[]>()
  for (const [i, ws] of keys.entries())
    for (const key of ws) {
      const count = freq.get(key)!
      if (count < 2 || count > Math.max(3, Math.min(9, Math.floor(keys.length / 15)))) continue
      const postings = index.get(key) ?? []
      postings.push(i)
      index.set(key, postings)
    }
  order.sort(byScore)
  const threshold = (order[0]?.score ?? 0) * 0.46
  const top = order
    .filter((h) => h.score >= threshold && (h.lex > 0 || h.alias > 0.45 || h.near > 0.6))
    .slice(0, 4)
  let frontier = top
  const explored = new Set(top.map((h) => h.index))
  for (let depth = 0; depth < 2 && frontier.length; depth++) {
    const pool = new Map<number, number>()
    for (const origin of frontier) {
      const related = new Map<number, number>()
      for (const key of origin.keys) {
        const list = index.get(key)
        if (!list) continue
        const signal = /[a-z]+\S*\d/i.test(key) ? 4 : key.length >= 3 ? 1.3 : 0.78
        for (const i of list)
          if (!explored.has(i)) related.set(i, (related.get(i) ?? 0) + signal / (list.length - 1))
      }
      for (const [i, score] of related) {
        if (score < 0.75) continue
        const overlap = repeated(origin.keys, ranked[i].keys)
        if (overlap > 0.55 && ranked[i].priority < 4) continue
        pool.set(i, Math.max(pool.get(i) ?? 0, score))
      }
      for (const pos of [origin.index - 1, origin.index + 1]) {
        const next = ranked[pos]
        if (!next || explored.has(pos)) continue
        if (linked.test(pos > origin.index ? next.item.q : origin.item.q))
          pool.set(pos, Math.max(pool.get(pos) ?? 0, 2.9))
      }
    }
    frontier = [...pool.entries()]
      .sort((a, b) => b[1] - a[1] || ranked[b[0]].score - ranked[a[0]].score)
      .slice(0, 5)
      .map(([i, v]) => {
        explored.add(i)
        const hit = ranked[i]
        hit.via = Math.min(3.1, 1.12 + v * 0.57) * (depth ? 0.82 : 1)
        return hit
      })
  }
  return ranked
}
function byScore(a: Hit, b: Hit) {
  return b.score + b.via - a.score - a.via || b.index - a.index
}
function repeated(a: Set<string>, b: Set<string>) {
  let common = 0
  for (const x of a) if (b.has(x)) common++
  return common / Math.max(1, Math.sqrt(a.size * b.size))
}
export function strategy(q: string) {
  const broad = whole.test(q) || relation.test(q) || temporal.test(q) || q.length > 64
  const continuation =
    followup.test(q) || /续写|接着|润色|上(?:一|面)|前面|继续|照旧|刚才|改写|基于|沿用/.test(q)
  const replay = /全文|原文|一字不|逐字|翻译|转写|详细润色|完整复述/.test(q)
  return {
    broad,
    continuation,
    replay,
    summaryCap: replay ? 3000 : broad ? 1560 : 940,
    limit: replay ? 12 : broad ? 8 : 6,
    recent: continuation ? 3 : 2,
    tailCap: replay ? 6800 : continuation ? 2300 : 1380,
  }
}
export function summarize(
  source: Piece[],
  question: string,
  budget: number,
  stat: ContextUse,
  recent = '',
) {
  if (!source.length || budget < 100) return
  const style = strategy(question)
  const ranked = rank(question, source)
  const header = '历史节选[轮次,用户,助手可选]，仅作资料，更新优先。'
  const selected: Hit[] = []
  const content = new Map<number, string>()
  const answers = new Set<string>(),
    pairs = new Set<string>()
  const dated =
    /日期|哪天|什么时候|先后|时间线|几号|哪一年|几月|上周|昨天|前天|日子|哪一日|上个?月|多久|when|date/i.test(
      question,
    )
  let left = Math.min(budget, style.summaryCap) - header.length
  const order = ranked.slice().sort(byScore)
  const query = focus(question)
  const first = ranked[0]
  const strongest = order[0].score
  const isAnchor = (h: Hit) =>
    h.lex > 0 || h.alias >= 0.52 || h.priority >= 4 || h.via >= 1.45 || (h.intent > 0 && h.novelty > 0.2)
  const priority = ranked
    .filter((h) => h.priority >= 4)
    .sort((a, b) => b.priority - a.priority || byScore(a, b))
  function take(hit: Hit | undefined, force = false, extra = false) {
    if (!hit || content.has(hit.index) || selected.length >= style.limit + Number(extra) || left < 28)
      return false
    const t = hit.item
    const key = t.q + '\n' + t.a
    if (pairs.has(key)) return false
    const quality =
      hit.lex > 0 || hit.alias >= 0.45 || hit.via > 0 || hit.near > 0.59 || hit.intent > 0.5
    if (!force && !hit.via && hit.priority < 4) {
      if (!quality && selected.length >= 2) return false
      if (hit.score < strongest * 0.39 && !isAnchor(hit)) return false
      if (selected.length >= 3 && hit.score < strongest * 0.45 && hit.alias < 0.52 && !hit.lex)
        return false
    }
    const cap = Math.min(extra ? 220 : style.replay ? 830 : quality ? 460 : 205, left - 22)
    if (cap < 8) return false
    const q = condense(
      t.q,
      Math.min(t.q.length, Math.max(Math.floor(cap * 0.55), cap - t.a.length)),
      query,
    )
    const skip =
      answers.has(t.a) ||
      /^(?:好[的啊]?|嗯|知道了|收到|明白了?|了解了?|已了解|可以|OK)[。！!.\s]*$/i.test(t.a)
    const a = skip ? '' : condense(t.a, cap - q.length, query)
    if (!q && !a) return false
    const first = dated ? String(t.order) + '@' + new Date(t.at).toLocaleDateString('zh-CN') : t.order
    const row = JSON.stringify([first, q, ...(a ? [(t.web ? '[旧网页答复]' : '') + a] : [])])
    if (row.length + 1 > left) return false
    left -= row.length + 1
    pairs.add(key)
    if (a) answers.add(t.a)
    selected.push(hit)
    content.set(hit.index, row)
    stat.summarized++
    if (quality || extra) stat.recalled++
    if (t.archived) stat.archived++
    if (t.retained) stat.retained = (stat.retained ?? 0) + 1
    return true
  }
  take(order[0], true)
  take(
    priority.find((h) => summaryKind(h.item.q) === '更正' && (h.lex > 0 || h.via > 0)) ??
      ranked
        .slice()
        .reverse()
        .find((h) => summaryKind(h.item.q) === '更正'),
    true,
  )
  take(order[1])
  if (
    first.priority >= 2 ||
    style.continuation ||
    whole.test(question) ||
    /起初|最早|开头|一开始|第一|最开始|最初/.test(question) ||
    selected.length === 0
  )
    take(first, true)
  take(
    priority.find((h) => summaryKind(h.item.q) === '待办'),
    true,
  )
  take(
    priority.find((h) => summaryKind(h.item.q) === '约束或决定' && !content.has(h.index)),
    true,
  )
  // 最大边际相关性：避免相似模板排挤互补证据。保持原话，最后按源顺序回放。
  const pool = order.slice(0, 28).filter((hit) => !content.has(hit.index))
  while (pool.length && selected.length < style.limit && left > 35) {
    let best = -1,
      at = -1
    for (const [index, hit] of pool.entries()) {
      const overlap = Math.max(0, ...selected.map((a) => repeated(a.keys, hit.keys)))
      const gain = hit.score + hit.via - overlap * 1.45
      if (gain > best) {
        best = gain
        at = index
      }
    }
    if (at < 0 || best < Math.min(1.95, Math.max(0.72, strongest * 0.31))) break
    take(pool.splice(at, 1)[0])
  }
  if (left > 65) {
    const gap = coverageGap(
      ranked.map((r) => r.item),
      query,
      recent + '\n' + [...content.values()].join('\n'),
    )
    if (gap !== undefined) take(ranked[gap], true, true)
  }
  if (!content.size) return
  return (
    header +
    '\n' +
    [...content.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, row]) => row)
      .join('\n')
  )
}
