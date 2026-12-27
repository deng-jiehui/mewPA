import { z } from 'zod'
import { trustedEndpoint, readJSON, type Fetcher } from './http'
import type { Evidence, Settings } from './state'

import { cleanText, safeLink } from './webText'
import { parseFeed, wikiDate, newsTerms, publicFeedUrl } from './feeds'
import { readText } from './http'
export { cleanText, safeLink, domainKey } from './webText'

type RawHit = { title: string; url: string; body: string; date?: string; kind?: Evidence['kind'] }
type Engine =
  | '规范词条'
  | 'NASA'
  | 'Mwmbl'
  | '中文百科'
  | '英文百科'
  | 'Crossref'
  | 'DataCite'
  | 'SearXNG'
  | 'Tavily'
  | '维基新闻'
  | '公开订阅'
  | 'Spaceflight News'
export type Job = { name: Engine; q: string; address?: string }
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
    if ((!news && out.length === 0) || main !== 'Mwmbl') out.push({ name: main, q })
    if (news) {
      out.push({ name: '维基新闻', q })
      if (q === queries[0]) {
        const feeds = new Set((opts.newsFeeds ?? []).slice(0, 3))
        if (zh) feeds.add('https://www.chinanews.com.cn/rss/scroll-news.xml')
        if (/航天|太空|宇航|卫星|火箭|月球|\b(space|satellite|nasa|rocket)\b/i.test(q)) {
          out.push({ name: 'Spaceflight News', q })
          out.push({ name: 'NASA', q })
        }
        for (const address of feeds) out.push({ name: '公开订阅', q, address })
      }
    } else {
      if (academic) out.push({ name: 'Crossref', q }, { name: 'DataCite', q })
      out.push({ name: zh ? '中文百科' : '英文百科', q })
      if (
        !academic &&
        q.length <= 48 &&
        !/[?？|/:,，]|怎么|什么|如何|多少|对比|区别|^what |^when |^compare /i.test(q)
      )
        out.push({ name: '规范词条', q })
      if (deep && zh && /[a-z]{3}/i.test(q))
        out.push({ name: '英文百科', q: q.match(/[a-z][a-z\d_.-]{1,}/gi)!.join(' ') })
    }
  }
  const seen = new Set<string>()
  return out
    .filter((j) => {
      const key = j.name + (j.address || j.q.toLowerCase())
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
        ? /^\d{4}-\d{2}-\d{2}$/.test(r.date)
          ? r.date
          : new Date(r.date).toISOString()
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
  if (name === '公开订阅' && job.address) {
    const url = publicFeedUrl(job.address)
    return parseFeed(url, await readText(fetcher, url, {}, signal, 7000))
  }
  if (name === 'NASA') {
    const data = await get(
      'https://www.nasa.gov/wp-json/wp/v2/posts?per_page=10&_fields=title,link,date_gmt,excerpt',
    )
    const items = z
      .array(
        z.object({
          title: z.object({ rendered: z.string() }),
          link: z.string(),
          date_gmt: z.string(),
          excerpt: z.object({ rendered: z.string() }),
        }),
      )
      .parse(data)
    return hits(
      items.map((t) => ({
        url: t.link,
        title: t.title.rendered,
        body: t.excerpt.rendered,
        date: t.date_gmt + 'Z',
        kind: 'news',
      })),
      name,
    ).filter((item) => item.host === 'www.nasa.gov')
  }
  if (name === 'Spaceflight News') {
    const term = newsTerms(q).length ? '' : q
    const records = await get(
      'https://api.spaceflightnewsapi.net/v4/articles/?limit=10' +
        (term ? '&search=' + encodeURIComponent(term) : ''),
    )
    const data = z
      .object({
        results: z.array(
          z.object({
            title: z.string(),
            url: z.string(),
            summary: z.string(),
            published_at: z.string(),
          }),
        ),
      })
      .parse(records)
    return hits(
      data.results.map((t) => ({ ...t, body: t.summary, date: t.published_at, kind: 'news' })),
      name,
    )
  }
  if (name === 'Mwmbl') {
    const rows = mwmbl.parse(await get('https://api.mwmbl.org/search/?s=' + encodeURIComponent(q)))
    return hits(
      rows.map((r) => ({ ...r, body: r.extract || '' })),
      name,
    )
  }
  if (name === '规范词条' || name === '中文百科' || name === '英文百科' || name === '维基新闻') {
    const lang =
      name === '英文百科' || ((news || name === '规范词条') && !/[\u3400-\u9fff]/.test(q)) ? 'en' : 'zh'
    const base = 'https://' + lang + (news ? '.wikinews.org' : '.wikipedia.org')
    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: q,
      gsrlimit: '5',
      gsrnamespace: '0',
      prop: 'extracts|info',
      inprop: 'url',
      explaintext: '1',
      exintro: '1',
      exchars: '550',
      exlimit: '5',
      formatversion: '2',
      format: 'json',
      origin: '*',
    })
    if (name === '规范词条') {
      for (const k of ['generator', 'gsrsearch', 'gsrlimit', 'gsrnamespace']) params.delete(k)
      params.set('titles', q)
      params.set('redirects', '1')
      params.set('converttitles', '1')
    }
    if (news) {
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
          date: news ? wikiDate(p.extract || '') : undefined,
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
    generic.parse(data).results.map((r) => ({
      url: r.url,
      title: r.title,
      body: r.content ?? '',
      date: r.published_date || r.publishedDate || undefined,
      kind: news ? 'news' : 'excerpt',
    })),
    name,
  )
}
