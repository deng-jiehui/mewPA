import { terms } from './ranking'
import { readJSON, type Fetcher } from './http'
import { z } from 'zod'
import type { Evidence } from './state'

export function lookupFocus(raw: string) {
  const s = raw.replace(/[\s？?。！!]+$/, '')
  const zh = s.match(
    /^([^，、。！？；]{2,24}?)的([^的，。！？；]{2,14}?)(?:是多少|是多少米|是多大|有多大|是什么|有多少|在哪[里儿]|为多少|是几|是哪[年天个]|是多高)$/,
  )
  if (zh) return { name: zh[1], property: zh[2] }
  const short = s.match(
    /^(.{2,23}?)(?:的)?(面积|人口|海拔|平均半径|直径|出生日期|时区|首都|成立时间|高度|开放时间)$/,
  )
  if (short) return { name: short[1], property: short[2] }
  const en = s.match(
    /^(?:what(?:'s| is)|how (?:large|long) is) (?:the )?([a-z ]{3,30}) of (?:the )?([a-z0-9 .-]{2,48})$/i,
  )
  if (en) return { name: en[2], property: en[1] }
}

// 用纯文本解析器，不创建 DOM、加载远端资源或执行页面脚本。
export async function extractField(html: string, property: string) {
  if (!html || html.length > 950000) return ''
  const wanted = terms(property)
  const values: { text: string; score: number }[] = []
  let inside = false,
    skip = 0,
    cell = '',
    chunks: string[] = []
  const ignored = new Set(['script', 'style', 'sup', 'math', 'noscript', 'template', 'svg'])
  const { Parser } = await import('htmlparser2')
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (
        skip ||
        ignored.has(tag) ||
        attrs.hidden !== undefined ||
        attrs['aria-hidden'] === 'true' ||
        /display\s*:\s*none/i.test(attrs.style || '')
      ) {
        skip++
        return
      }
      if (tag === 'tr') {
        inside = true
        chunks = []
      }
      if (inside && ['td', 'th'].includes(tag)) cell = ''
    },
    ontext(s) {
      if (inside && !skip && cell.length < 420) cell += s
    },
    onclosetag(tag) {
      if (skip) {
        skip--
        return
      }
      if (!inside) return
      if (tag === 'th' || tag === 'td') chunks.push(cell.replace(/\s+/g, ' ').trim())
      if (tag === 'tr') {
        inside = false
        if (
          chunks.length !== 2 ||
          !chunks[0] ||
          !chunks[1] ||
          chunks[0].length > 48 ||
          chunks[1].length > 230
        )
          return
        const [name, value] = chunks
        const confidence =
          name.toLowerCase() === property.toLowerCase()
            ? 2
            : wanted.filter((t) => name.toLowerCase().includes(t)).length / Math.max(1, wanted.length)
        if (confidence >= 0.67) values.push({ score: confidence, text: name + '：' + value })
      }
    },
  })
  parser.end(html)
  return values.sort((a, b) => b.score - a.score)[0]?.text || ''
}
export async function readField(row: Evidence, field: string, fetcher: Fetcher, signal?: AbortSignal) {
  if (!['zh.wikipedia.org', 'en.wikipedia.org'].includes(row.host)) return ''
  const args = new URLSearchParams({
    action: 'parse',
    page: row.title,
    section: '0',
    prop: 'text',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  if (row.host.startsWith('zh')) args.set('variant', 'zh-hans')
  const json = await readJSON(fetcher, 'https://' + row.host + '/w/api.php?' + args, {}, signal, 7500)
  const response = z.object({ parse: z.object({ title: z.string(), text: z.string() }) }).parse(json)
  if (response.parse.title !== row.title) return ''
  return extractField(response.parse.text, field)
}
