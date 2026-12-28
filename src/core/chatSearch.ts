import type { Fetcher } from './http'
import type { SearchReport } from './search'
import { publicDefinition, subjectOf, weatherIntent, publicForecast, generalNews } from './publicTopics'

// 手机和已配对的电脑共用同一组检索词。原句仅供回答，不直接当作百科词条。
export async function searchConversation(
  raw: string,
  lookup: (query: string) => Promise<SearchReport>,
  options: { now: number; signal?: AbortSignal; fetcher?: Fetcher; step?: (s: string) => void },
): Promise<SearchReport> {
  const { now, signal, fetcher = fetch, step } = options
  const weather = weatherIntent(raw)
  if (weather) {
    const topic = weather.city + '天气'
    const response: SearchReport = {
      at: now,
      queries: [topic],
      channels: [],
      warnings: [],
      evidence: [],
    }
    step?.('正在查找城市和天气预报')
    try {
      response.evidence = await publicForecast(weather, fetcher, now, signal)
      response.channels.push({ name: 'Open-Meteo', ok: true, count: response.evidence.length })
      if (!response.evidence.length) response.warnings.push('请用城市名查询，例如「上海明天天气」')
    } catch (e) {
      if (signal?.aborted) throw e
      response.channels.push({ name: 'Open-Meteo', ok: false, count: 0 })
      response.warnings.push('未取得最新天气数据')
    }
    return response
  }
  const subject = subjectOf(raw)
  const news = generalNews(raw)
  const report = await lookup(subject || (news ? '新闻' : raw))
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError')
  if (news) {
    const days = /今天|今日|24小时/.test(raw) ? 1 : /本周|一周/.test(raw) ? 7 : 3
    report.evidence = report.evidence
      .filter((e) => {
        const ts = Date.parse(e.date ?? '')
        return e.kind === 'news' && ts <= now && ts >= now - days * 86400000
      })
      .sort((a, b) => Date.parse(b.date!) - Date.parse(a.date!))
    return report
  }
  const focus =
    subject && /^(?:[\u3400-\u9fff]{2,8}|[a-z0-9._+#-]{2,24})$/i.test(subject) ? subject : undefined
  if (focus) {
    const key = focus.toLowerCase()
    const matches = report.evidence.filter(
      (e) =>
        e.title.toLowerCase().includes(key) ||
        (e.kind === 'summary' && e.snippet.toLowerCase().includes(key)),
    )
    const strong = matches.some((e) => e.kind === 'summary' || e.title.toLowerCase() === key)
    report.evidence = matches
    // 百科与规范词条可能同时不可用。只用公开短词查独立词典，不带对话、授权或个人设置。
    if (!strong && /^[\u3400-\u9fff]{2,10}$/u.test(focus) && report.channels.length < 8) {
      step?.('正在用关键词补查词典')
      try {
        const extra = await publicDefinition(focus, fetcher, signal)
        report.channels.push({ name: '维基词典', count: extra.length, ok: true })
        if (extra.length)
          report.evidence = [...extra, ...matches.filter((e) => e.host !== 'zh.wiktionary.org')].slice(
            0,
            8,
          )
      } catch (e) {
        if (signal?.aborted) throw e
        report.channels.push({ name: '维基词典', count: 0, ok: false })
      }
    }
  }
  return report
}
