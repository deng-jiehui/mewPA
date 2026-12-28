import { newsMatch } from './feeds'
import type { Settings, Evidence, Trace } from './state'
import { bm25, terms, similarity } from './ranking'
import { lookupFocus, readField } from './details'
import { blocked } from './memory'
import { fetchJob, jobsFor, domainKey, cleanText } from './providers'
import { NetworkError, type Fetcher } from './http'
import { subjectOf } from './publicTopics'
export { cleanText, safeLink, domainKey } from './providers'
export { trustedEndpoint } from './http'

export function avoidsWeb(s: string) {
  return /不要(?:用)?(?:上网|联网|搜索|外查)|不(?:必|需|要)?联[网網]|别搜|不用搜|请勿.{0,5}(?:搜索|联网)|只(?:能)?(?:在本地|用我|看我|根据我)|do not (?:search|browse)|offline only/i.test(
    s,
  )
}
export function planQueries(s: string, deep = false) {
  if (avoidsWeb(s) || blocked(s) || s.length > 500 || /https?:\/\/|file:\/|\x60{3}|[<>]|[\r\n]/i.test(s))
    return []
  const q =
    subjectOf(s) ??
    s
      .trim()
      .replace(
        /^(?:麻烦|请|帮我|帮忙|联网|上网|在网上|网上|网络|搜索|搜一搜|搜一下|查一下|查一查|检索|核实|查找|查询|深度|搜|[：:,，\s])+/,
        '',
      )
      .replace(/(?:[\s，,。！!?？]+|的资料|的相关信息)$/g, '')
      .trim()
  if (!q || q.length > 200) return []
  const queries = [q]
  if (deep) {
    const pair = q.match(
      /^(?:对比一下|比较一下|对比|比较)?(.{1,35}?)(?:和|与|、| vs\.? | and )(.{1,35}?)(?:的|在)(.{1,45})$/i,
    )
    if (pair) queries.push(pair[1] + ' ' + pair[3], pair[2] + ' ' + pair[3])
    else if (/[；;]|以及|同时查/.test(q)) queries.push(...q.split(/[；;]|以及|同时查/))
    else {
      const core = q
        .replace(/^(?:什么是|介绍一下|介绍|关于|最新的?|近期|近日|what is |who is |when was )/i, '')
        .replace(
          /(?:是什么|有哪些|怎么用|有多大|是多少|什么时候|何时|在哪[里儿]?|哪一年|哪年|开馆时间|开放时间|的?简介|的?历史|最新消息|新闻|的?官网).*$/,
          '',
        )
        .replace(/的$/, '')
        .trim()
      if (core.length >= 2) queries.push(core)
      const lead = q.match(/^([a-z0-9][a-z0-9._+#-]{2,})[\s\u3400-\u9fff]/i)
      if (lead) queries.push(lead[1])
    }
  }
  return [...new Set(queries.map((t) => t.trim()).filter(Boolean))].slice(0, 3)
}
export interface SearchOptions {
  deep?: boolean
  official?: boolean
  key?: string
  signal?: AbortSignal
  fetcher?: Fetcher
  now?: number
  step?: (s: string) => void
}
export interface SearchReport extends Pick<Trace, 'at' | 'queries' | 'warnings' | 'channels'> {
  evidence: Evidence[]
}
const dateFilter = (s: string) =>
  /今天|今日|24小时|today/i.test(s) ? 1 : /一周|7天|本周|this week/i.test(s) ? 7 : 31

export async function webSearch(
  raw: string,
  settings: Settings,
  opts: SearchOptions = {},
): Promise<SearchReport> {
  const input = planQueries(raw, false)[0]
  if (!input) throw Error('只搜索简短的公开问题。请去掉私人信息、链接和附加指令。')
  const news = /最新消息|快讯|热点|近期报道|新闻|\bnews\b|最近.{0,8}动态/i.test(raw)
  const academic = /论文|研究综述|学术|文献|paper\b|arxiv|research/i.test(raw)
  const cleaned = academic
    ? input
        .replace(/^(?:查找|找|搜索|关于|论文|文献|检索|学术|有关|[:： ])+/, '')
        .replace(/\s*(?:相关|的|研究)?(?:论文|文献|研究综述)$/, '')
        .trim()
    : news
      ? input
          .replace(/^(?:最近|近一周|本周|今天|今日|一周|最新)+/, '')
          .replace(/\s*(?:最新消息|新闻|快讯)$/, '')
          .trim()
      : input
  const queries = planQueries(cleaned || input, opts.deep)
  if (!queries.length) throw Error('请描述希望查询的具体主题')
  const focus = !news && !academic ? lookupFocus(input) : undefined
  if (focus && !queries.includes(focus.name)) queries.splice(1, 0, focus.name)
  queries.splice(3)
  const jobs = jobsFor(queries, settings, news, academic, !!opts.deep).slice(0, focus ? 7 : 8)
  const now = opts.now ?? Date.now()
  const channels: Trace['channels'] = []
  const warnings: string[] = []
  const byUrl = new Map<string, { item: Evidence; rrf: number; coverage: Set<string> }>()
  opts.step?.('正在查找公开资料')
  const batches = await Promise.allSettled(
    jobs.map((j) => fetchJob(j, settings, opts.fetcher ?? fetch, opts.key, news, opts.signal)),
  )
  if (opts.signal?.aborted) throw new DOMException('已取消', 'AbortError')
  let lost = 0
  for (const [i, batch] of batches.entries()) {
    const job = jobs[i]
    const items = batch.status === 'fulfilled' ? batch.value : []
    const acceptable = items.filter((r) => {
      if (!news) return true
      const sample = r.title + ' ' + r.snippet
      if (
        !queries.some(
          (q) => newsMatch(q, sample) || terms(q).some((w) => sample.toLowerCase().includes(w)),
        )
      )
        return false
      const since = now - Date.parse(r.date ?? '')
      const ok = Number.isFinite(since) && since >= 0 && since <= dateFilter(raw) * 86400000
      if (!ok) lost++
      return ok
    })
    channels.push({
      name: job.address ? new URL(job.address).hostname : job.name,
      count: acceptable.length,
      ok: batch.status === 'fulfilled',
    })
    const seen = new Set<string>()
    for (const [idx, row] of acceptable.entries()) {
      if (seen.has(row.url)) continue
      seen.add(row.url)
      const rec = byUrl.get(row.url) ?? { item: row, rrf: 0, coverage: new Set<string>() }
      rec.coverage.add(job.q)
      rec.rrf += 1 / (20 + idx + 1) + (job.name === '规范词条' ? 0.34 : 0)
      if (row.snippet.length > rec.item.snippet.length) rec.item = row
      byUrl.set(row.url, rec)
    }
  }
  const limited = batches.some(
    (batch) =>
      batch.status === 'rejected' && batch.reason instanceof NetworkError && batch.reason.status === 429,
  )
  if (limited) warnings.push('部分检索源暂时限流（HTTP 429）')
  const errors = [...new Set(channels.filter((e) => !e.ok).map((e) => e.name))]
  if (errors.length) warnings.push(errors.join('、') + ' 暂时没有响应，结果可能不完整')
  if (lost) warnings.push('已排除无明确日期或不在时段内的报道')
  if (news && settings.search === 'public')
    warnings.push('免密新闻源覆盖有限，可在设置中连接自己的搜索服务')
  const rows = [...byUrl.values()]
  if (focus) {
    const page = rows.find(
      (v) => v.item.kind === 'summary' && v.item.title.toLowerCase() === focus.name.toLowerCase(),
    )
    if (page) {
      opts.step?.('核对词条中的具体字段')
      try {
        const result = await readField(page.item, focus.property, opts.fetcher ?? fetch, opts.signal)
        if (result) {
          page.item.snippet = (cleanText(result) + '。' + page.item.snippet).slice(0, 660)
          page.rrf += 0.3
        }
        channels.push({ name: '词条字段', ok: true, count: result ? 1 : 0 })
      } catch {
        if (opts.signal?.aborted) throw new DOMException('已取消', 'AbortError')
        channels.push({ name: '词条字段', ok: false, count: 0 })
        warnings.push('未能读取匹配词条中的表格')
      }
    }
  }
  const lexical = bm25(
    queries.join(' '),
    rows.map((r) => r.item.title + ' ' + r.item.title + ' ' + r.item.snippet),
  )
  const max = Math.max(1, ...lexical)
  const weighted = rows
    .map((r, i) => {
      const e = r.item
      const primary = /(?:^|\.)(?:gov|edu|ac|int)(?:\.|$)|^docs\./i.test(e.host)
      const exact = queries.some(
        (q) =>
          q.toLowerCase() === e.title.toLowerCase() ||
          e.title.toLowerCase().startsWith(q.toLowerCase() + ':'),
      )
      const matches = queries.some(
        (q) =>
          (news && newsMatch(q, e.title + ' ' + e.snippet)) ||
          terms(q).length === 0 ||
          terms(q).some((w) => (e.title + ' ' + e.snippet).toLowerCase().includes(w)),
      )
      const subjectPresent =
        !focus || (e.title + ' ' + e.snippet).toLowerCase().includes(focus.name.toLowerCase())
      return {
        e,
        queries: r.coverage,
        words: new Set(terms(e.title + ' ' + e.snippet.slice(0, 80))),
        score:
          !matches || !subjectPresent
            ? 0
            : 6 * r.rrf +
              lexical[i] / max +
              (exact ? 0.58 : 0) +
              (primary ? (opts.official ? 0.6 : 0.15) : 0) +
              (e.kind === 'summary' ? 0.08 : 0) +
              (academic && e.kind === 'paper' ? 1.65 : 0),
      }
    })
    .filter((v) => v.score > 0)
  // 贪心覆盖子问题，同时压低同站和近重复段落的排序。
  const chosen: typeof weighted = []
  const hosts = new Map<string, number>()
  const covered = new Set<string>()
  while (weighted.length && chosen.length < (opts.deep ? 8 : 5)) {
    const candidates = weighted
      .map((v, i) => {
        const prior = Math.max(0, ...chosen.map((z) => similarity(v.words, z.words)))
        const same = hosts.get(domainKey(v.e.host)) || 0
        const extra = [...v.queries].some((q) => !covered.has(q))
        return { i, score: v.score - 0.42 * prior - 0.32 * same + (extra ? 0.35 : 0), dup: prior > 0.9 }
      })
      .filter((z) => !z.dup)
      .sort((a, b) => b.score - a.score)
    if (!candidates.length) break
    const [best] = weighted.splice(candidates[0].i, 1)
    chosen.push(best)
    const host = domainKey(best.e.host)
    hosts.set(host, 1 + (hosts.get(host) || 0))
    best.queries.forEach((q) => covered.add(q))
  }
  if (covered.size < queries.length && chosen.length) warnings.push('部分子问题还没有匹配资料')
  if (opts.deep && hosts.size === 1) warnings.push('仅一个站点提供相关内容，尚未跨站核实')
  opts.step?.('正在整理 ' + chosen.length + ' 条来源')
  return { evidence: chosen.map((v) => v.e), channels, queries, warnings, at: now }
}
export function formatEvidence(evidence: Evidence[]) {
  return JSON.stringify(
    evidence.map((s, i) => ({
      id: i + 1,
      title: s.title,
      domain: s.host,
      type: s.kind,
      date: s.date ?? null,
      text: s.snippet,
    })),
  )
}

const nums = (s: string) =>
  (
    s
      .normalize('NFKC')
      .replace(/(\d),(?=\d{3}\b)/g, '$1')
      .match(/\d+(?:\.\d+)*/g) ?? []
  ).map((n) => (/^\d+\.\d+$/.test(n) ? n.replace(/0+$/, '').replace(/\.$/, '') : n))
export function checkCitations(answer: string, refs: Evidence[]) {
  if (!answer.trim() || !refs.length) return '没有可用证据'
  if (/\bwww\.|https?:\/\/|\]\(|<[^>]*>|【\d+】|\[\s*[sS]/i.test(answer)) return '请只用方括号数字引用'
  const text = answer.replace(/([。？！!?]|\.(?=\s|\[))\s*((?:\[\d+\][ \t]*)+)/g, ' $2$1')
  let claims = 0
  for (const sentence of text.split(/[。！？!?\n]|\.\s+/)) {
    const claim = sentence
      .replace(/\[\d+\]/g, '')
      .replace(/^\s*(?:[-*•]|\d+[、.)])\s*/, '')
      .trim()
    const ids = [...sentence.matchAll(/\[(\d+)\]/g)].map((t) => Number(t[1]))
    if (ids.some((i) => !refs[i - 1])) return '来源编号不存在'
    if (!claim) continue
    if (!ids.length) return '每句话都需要同句引用'
    claims++
    const context = ids.map((i) => refs[i - 1].title + ' ' + refs[i - 1].snippet).join(' ')
    const available = new Set(nums(context))
    if (nums(claim).some((t) => !available.has(t))) return '数字与所引摘录不一致'
    const tokens = terms(claim)
    if (
      tokens.length > 0 &&
      !tokens.some((t) => context.toLowerCase().includes(t)) &&
      !/证据不足|无法确认|无法核实/.test(claim)
    )
      return '陈述与引用缺乏文本关联'
    if (/不存在|从未发生|没有发生|did not occur|never happened/i.test(claim) && !context.includes(claim))
      return '当前摘录不能证明绝对否定'
  }
  return claims ? '' : '没有引用对应的完整句子'
}
