import { safeLink, cleanText } from './webText'
import type { Evidence } from './state'
export function publicFeedUrl(value: string) {
  const safe = safeLink(value)
  if (!safe || !safe.startsWith('https://') || /[?#]/.test(value) || value.length > 320)
    throw Error('请输入不带参数和登录信息的公开 HTTPS 订阅地址')
  return safe
}

export function feedList(raw: string) {
  const list = raw
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean)
  if (list.length > 3) throw Error('最多添加三个公开订阅源')
  return [...new Set(list.map(publicFeedUrl))]
}

export function newsTerms(q: string) {
  const hints: Array<[RegExp, string[]]> = [
    [/航天|太空|宇航/, ['space', 'orbit', 'astronaut', 'nasa', 'satellite', 'rocket', 'lunar']],
    [/火箭/, ['rocket']],
    [/月球/, ['moon', 'lunar']],
    [/空间站/, ['space station']],
    [/人工智能/, ['artificial intelligence', ' ai ']],
  ]
  return hints.filter(([query]) => query.test(q)).flatMap(([, words]) => words)
}
export function newsMatch(q: string, text: string) {
  const body = ' ' + text.toLowerCase() + ' '
  return (
    /^(?:新闻|热点|快讯|时事|要闻|头条|最新|news)$/i.test(q) ||
    newsTerms(q).some((word) => body.includes(word))
  )
}
export function wikiDate(body: string) {
  const zh = body.match(/^[【\s]*(\d{4})年(\d{1,2})月(\d{1,2})日/)
  if (zh) return zh[1] + '-' + zh[2].padStart(2, '0') + '-' + zh[3].padStart(2, '0')
  return body.match(/^(?:[A-Za-z]+, )?([A-Za-z]+ \d{1,2}, \d{4})/)?.[1]
}

// 只解析相同站点的公开条目，不请求文章、附件和外部实体。
export async function parseFeed(address: string, xml: string): Promise<Evidence[]> {
  const url = publicFeedUrl(address)
  const host = new URL(url).hostname
  if (
    xml.length > 1200000 ||
    /<!\s*(?:DOCTYPE|ENTITY)/i.test(xml) ||
    !/<(?:feed|rss)(?:\s|>)/i.test(xml)
  )
    throw Error('订阅文档不合规')
  const { Parser } = await import('htmlparser2')
  const output: Evidence[] = []
  let record: Record<string, string> | null = null
  let tag = ''
  let level = 0
  let fieldDepth = 0
  let entries = 0
  const parse = new Parser(
    {
      onopentag(t, attrs) {
        level++
        if (level > 40) throw Error('订阅文档结构异常')
        const name = t.toLowerCase()
        if (name === 'item' || name === 'entry') {
          entries++
          record = Object.create(null) as Record<string, string>
          return
        }
        if (
          record &&
          !tag &&
          ['title', 'description', 'summary', 'link', 'pubdate', 'published'].includes(name)
        ) {
          if (name === 'link' && attrs.rel && attrs.rel !== 'alternate') return
          tag = name
          fieldDepth = level
          if (tag === 'link' && attrs.href) record.link = attrs.href
        }
      },
      ontext(value) {
        if (record && tag && (record[tag]?.length ?? 0) < 2000)
          record[tag] = (record[tag] || '') + value.slice(0, 2000)
      },
      onclosetag(t) {
        if (level === fieldDepth) tag = ''
        level--
        if (!record || !['entry', 'item'].includes(t.toLowerCase())) return
        const item = record
        record = null
        tag = ''
        if (entries > 100 || !item.title || !item.link) return
        const pub = item.published || item.pubdate || ''
        const title = cleanText(item.title).slice(0, 150)
        const snippet = cleanText(item.description || item.summary || '').slice(0, 660)
        if (!title || snippet.length < 8 || !Number.isFinite(Date.parse(pub))) return
        let target: string | null
        try {
          target = safeLink(new URL(item.link.trim(), url).href)
        } catch {
          return
        }
        if (!target || new URL(target).hostname !== host) return
        output.push({
          url: target,
          host,
          snippet,
          title,
          kind: 'news',
          engine: 'RSS · ' + host,
          date: new Date(pub).toISOString(),
        })
      },
    },
    { xmlMode: true, decodeEntities: true },
  )
  parse.end(xml)
  return output
}
