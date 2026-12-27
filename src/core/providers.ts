import { z } from 'zod'
import { trustedEndpoint, readJSON, type Fetcher } from './http'
import type { Evidence, Settings } from './state'

export function cleanText(raw: string) {
  return raw
    .replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(
      /&(?:nbsp|amp|quot|lt|gt|#39);/gi,
      (m) =>
        ({ '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#39;': "'" })[m] ||
        ' ',
    )
    .replace(/\[\s*[sS]?\d+\s*\]|[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export function safeLink(raw: string) {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase().replace(/\.$/, '')
    if (
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password ||
      u.port ||
      !host.includes('.') ||
      /^\d+(?:\.\d+){3}$|[:\[\]]|\.(local|localhost|internal|lan|home)$/.test(host) ||
      raw.length > 1700
    )
      return null
    u.hash = ''
    for (const key of [...u.searchParams.keys()])
      if (/^(utm_.+|fbclid|gclid|msclkid|ref_src)$/i.test(key)) u.searchParams.delete(key)
    return u.href
  } catch {
    return null
  }
}
export function domainKey(raw: string) {
  const parts = raw.toLowerCase().split('.')
  const count = /\.(com|net|org|gov|edu|ac|co)\.(hk|tw|cn|uk|jp|kr|sg|au|nz|br|in)$/.test(raw) ? 3 : 2
  return parts.slice(-count).join('.')
}
type RawHit = { title: string; url: string; body: string; date?: string; kind?: Evidence['kind'] }
type Engine =
  'Mwmbl' | '中文百科' | '英文百科' | 'Crossref' | 'DataCite' | 'SearXNG' | 'Tavily' | '维基新闻'
export type Job = { name: Engine; q: string }
export function jobsFor(
  queries: string[],
  opts: Settings,
  news: boolean,
  academic: boolean,
  deep: boolean,
): Job[] {
  const out: Job[] = []
  for (const q of queries) {
    const zh = /[\u3400-\u9fff]/.test(q)
    const main = opts.search === 'searxng' ? 'SearXNG' : opts.search === 'tavily' ? 'Tavily' : 'Mwmbl'
    if (out.length === 0 || main !== 'Mwmbl') out.push({ name: main, q })
    if (news) out.push({ name: '维基新闻', q })
    else {
      if (academic) out.push({ name: 'Crossref', q }, { name: 'DataCite', q })
      out.push({ name: zh ? '中文百科' : '英文百科', q })
      if (deep && zh && /[a-z]{3}/i.test(q))
        out.push({ name: '英文百科', q: q.match(/[a-z][a-z\d_.-]{1,}/gi)!.join(' ') })
    }
  }
  const seen = new Set<string>()
  return out
    .filter((j) => {
      const key = j.name + j.q.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 8)
}

const parts = z
  .union([z.string(), z.array(z.object({ value: z.string() }))])
  .transform((t) => (typeof t === 'string' ? t : t.map((i) => i.value).join('')))
const mwmbl = z.array(z.object({ title: parts, url: z.string(), extract: parts.nullish() }))
const wiki = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: z.string(),
            fullurl: z.string().optional(),
            extract: z.string().optional(),
            index: z.number().optional(),
            revisions: z.array(z.object({ timestamp: z.string() })).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  error: z.unknown().optional(),
})
const crossref = z.object({
  message: z.object({
    items: z.array(
      z.object({
        title: z.array(z.string()).optional(),
        URL: z.string().optional(),
        abstract: z.string().optional(),
        published: z.object({ 'date-parts': z.array(z.array(z.number())) }).optional(),
        'container-title': z.array(z.string()).optional(),
      }),
    ),
  }),
})
const generic = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      content: z.string().nullish(),
      publishedDate: z.string().nullish(),
      published_date: z.string().nullish(),
    }),
  ),
})
function hits(rows: RawHit[], engine: string): Evidence[] {
  return rows.slice(0, 12).flatMap((r) => {
    const url = safeLink(r.url)
    const title = cleanText(r.title).slice(0, 150)
    const snippet = cleanText(r.body).slice(0, 660)
    if (!url || !title || snippet.length < 8) return []
    const date =
      r.date && Number.isFinite(Date.parse(r.date))
        ? new Date(r.date).toISOString().slice(0, 10)
        : undefined
    return [
      { url, title, host: new URL(url).hostname, engine, snippet, kind: r.kind || 'excerpt', date },
    ]
  })
}
export async function fetchJob(
  job: Job,
  settings: Settings,
  fetcher: Fetcher,
  key: string | undefined,
  news: boolean,
  signal?: AbortSignal,
) {
  const { name, q } = job
  const get = (url: string, init?: RequestInit) => readJSON(fetcher, url, init, signal)
  if (name === 'Mwmbl') {
    const rows = mwmbl.parse(await get('https://api.mwmbl.org/search/?s=' + encodeURIComponent(q)))
    return hits(
      rows.map((r) => ({ ...r, body: r.extract || '' })),
      name,
    )
  }
  if (name === '中文百科' || name === '英文百科' || name === '维基新闻') {
    const lang = name === '英文百科' || (news && !/[\u3400-\u9fff]/.test(q)) ? 'en' : 'zh'
    const base = 'https://' + lang + (news ? '.wikinews.org' : '.wikipedia.org')
    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: q,
      gsrlimit: '5',
      gsrnamespace: '0',
      prop: news ? 'extracts|info|revisions' : 'extracts|info',
      inprop: 'url',
      explaintext: '1',
      exintro: '1',
      exchars: '550',
      exlimit: '5',
      formatversion: '2',
      format: 'json',
      origin: '*',
    })
    if (news) {
      params.set('rvprop', 'timestamp')
      params.set('rvdir', 'newer')
      params.set('gsrsort', 'create_timestamp_desc')
    }
    if (lang === 'zh') params.set('variant', 'zh-hans')
    const data = wiki.parse(await get(base + '/w/api.php?' + params))
    if (data.error) throw Error('百科源不可用')
    return hits(
      (data.query?.pages ?? [])
        .sort((a, b) => (a.index || 0) - (b.index || 0))
        .map((p) => ({
          title: p.title,
          url: p.fullurl || base + '/wiki/' + encodeURIComponent(p.title),
          body: p.extract || '',
          date: p.revisions?.[0]?.timestamp,
          kind: news ? 'news' : 'summary',
        })),
      name,
    )
  }
  if (name === 'DataCite') {
    const term = q.replace(/[^\p{L}\p{N}_.+ -]/gu, ' ').trim()
    if (!term) return []
    const params = new URLSearchParams({
      query: 'titles.title:"' + term + '"',
      prefix: '10.48550',
      'page[size]': '8',
    })
    const value = await get('https://api.datacite.org/dois?' + params)
    const papers = z
      .object({
        data: z.array(
          z.object({
            id: z.string(),
            attributes: z.object({
              titles: z.array(z.object({ title: z.string() })),
              descriptions: z
                .array(z.object({ description: z.string(), descriptionType: z.string() }))
                .optional(),
              publicationYear: z.number().optional(),
            }),
          }),
        ),
      })
      .parse(value)
    return hits(
      papers.data
        .filter((p) => /^10\.48550\/arxiv\.[a-z0-9./-]+$/i.test(p.id))
        .map((p) => ({
          url: 'https://doi.org/' + p.id,
          title: p.attributes.titles[0]?.title ?? '',
          kind: 'paper',
          body:
            p.attributes.descriptions?.find((t) => t.descriptionType === 'Abstract')?.description ||
            'arXiv · ' + (p.attributes.publicationYear ?? '') + ' · ' + p.id,
        })),
      name,
    )
  }
  if (name === 'Crossref') {
    const data = crossref.parse(
      await get('https://api.crossref.org/works?rows=6&query.title=' + encodeURIComponent(q)),
    )
    return hits(
      data.message.items.map((t) => {
        const year = t.published?.['date-parts']?.[0]?.[0]
        return {
          title: t.title?.[0] ?? '',
          url: t.URL || '',
          kind: 'paper',
          body:
            t.abstract || [t['container-title']?.[0], year, t.title?.[0]].filter(Boolean).join(' · '),
        }
      }),
      name,
    )
  }
  let data: unknown
  if (name === 'Tavily') {
    if (!key) throw Error('需要本次会话的 Tavily 密钥')
    data = await get('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        query: q,
        topic: news ? 'news' : 'general',
        search_depth: 'basic',
        max_results: 7,
        include_answer: false,
      }),
    })
  } else {
    const params = new URLSearchParams({
      q,
      format: 'json',
      categories: news ? 'news' : 'general',
      language: /[\u3400-\u9fff]/.test(q) ? 'zh-CN' : 'auto',
    })
    data = await get(trustedEndpoint(settings.indexUrl) + '/search?' + params)
  }
  return hits(
    generic
      .parse(data)
      .results.map((r) => ({
        url: r.url,
        title: r.title,
        body: r.content ?? '',
        date: r.published_date || r.publishedDate || undefined,
        kind: news ? 'news' : 'excerpt',
      })),
    name,
  )
}
