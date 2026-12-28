import { z } from 'zod'
import { readJSON, type Fetcher } from './http'
import type { Evidence } from './state'
import { cleanText, safeLink } from './webText'

function stripRequest(raw: string) {
  return raw
    .trim()
    .replace(
      /^(?:(?:麻烦你?|请问|请|你知道|我想知道|我想问一下|你觉得|帮我|联网|上网|查一下|搜一下|搜索|查查|搜搜|查|搜)[\s，,：:]*)+/,
      '',
    )
    .replace(/[？?！!。，,\s]+$/, '')
    .trim()
}
// 只删提问的外壳。保留修饰词、数字和否定词，原句仍传给回答模型。
export function subjectOf(raw: string) {
  const q = stripRequest(raw)
  const match =
    q.match(
      /^(?:(?:这个)?世界上|世界范围内|地球上|现实(?:生活)?中|世上|全球|网上)?(?:到底|究竟|真的|真|还)?(?:有没有|有无|是否存在|存在着?|有(?=.{1,42}吗$))(.{1,90}?)(?:这种(?:人|事|东西)|这个(?:人|词|东西))?(?:吗|么|呢|啊|嘛)?$/u,
    ) ??
    q.match(/^(.{1,42}?)(?:一词)?(?:是什么意思|是啥意思|怎么解释|这个词什么意思|真的存在吗|是否存在)$/u)
  const term = match?.[1]
    .trim()
    .replace(/^[“「『"]|[”」』"]$/gu, '')
    .trim()
  return term && term.length >= 2 && !/[，、；：。|?？]/.test(term) ? term : undefined
}
export function generalNews(raw: string) {
  const q = stripRequest(raw).replace(/\s/g, '')
  if (!/(?:新闻|要闻|快讯|头条|时事|热点)/.test(q)) return false
  return (
    q.replace(
      /今天|今日|最近|现在|最新|本周|这周|这几天|这两天|每日|的|有|什么|哪些|重要|重大|热门|实时|新鲜|推荐|几条|看看|看|一下子|一下|综合|给我|新闻|要闻|快讯|头条|时事|热点|吗|呢|啥|汇总|速览|联播|简报/g,
      '',
    ) === ''
  )
}
export function needsCity(raw: string) {
  const q = stripRequest(raw).replace(/[\s，,的]/g, '')
  return /^(?:我们|我)?(?:今天|今日|明天|后天|现在|目前|当前|这里|当地|附近|本地|这边|所在城市|所在位置){0,3}(?:天气|温度|气温)(?:预报)?(?:怎么样|怎样|如何|是多少度|多少度|是多少|多少|好不好|情况|呢|吗)?$/.test(
    q,
  )
}
export function weatherIntent(raw: string) {
  const q = stripRequest(raw).replace(/[\s，,的]/g, '')
  const m = q.match(
    /^(今天|今日|明天|后天|现在|目前|当前)?([\u3400-\u9fff]{2,8}?)(今天|今日|明天|后天|现在|目前|当前)?(?:天气|气温|温度)(?:预报)?(?:怎么样|怎样|如何|是多少度|多少度|是多少|多少|好不好|情况|呢|吗)?$/,
  )
  if (!m || /附近|本地|这里|我家|我们|当地|所在|位置|这边|历史|现象|变化|全球|什么|有多/.test(m[2]))
    return
  const day = m[1] || m[3]
  return { city: m[2], offset: day === '明天' ? 1 : day === '后天' ? 2 : 0 }
}

export async function publicDefinition(
  word: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<Evidence[]> {
  const args = new URLSearchParams({
    action: 'query',
    titles: word,
    format: 'json',
    formatversion: '2',
    prop: 'extracts|info',
    inprop: 'url',
    explaintext: '1',
    exchars: '850',
    redirects: '1',
    converttitles: '1',
    origin: '*',
    variant: 'zh-hans',
  })
  const raw = await readJSON(fetcher, 'https://zh.wiktionary.org/w/api.php?' + args, {}, signal, 5800)
  const entry = z
    .object({
      query: z.object({
        pages: z.array(
          z.object({
            title: z.string(),
            extract: z.string().optional(),
            fullurl: z.string().optional(),
          }),
        ),
      }),
    })
    .parse(raw).query.pages[0]
  if (!entry?.extract || entry.title !== word) return []
  const url = safeLink(
    entry.fullurl || 'https://zh.wiktionary.org/wiki/' + encodeURIComponent(entry.title),
  )
  if (!url || new URL(url).hostname !== 'zh.wiktionary.org') return []
  const senses = entry.extract
    .split(
      /^=+\s*(?:翻译|翻譯|参见|相關詞|参考资料|同义词|同義詞|近义词|近義詞|延伸阅读|引文|衍生词|衍生詞)\s*=+/m,
    )[0]
    .split(/\n/)
    .map((line) => cleanText(line))
    .filter(
      (line) =>
        line !== word &&
        line.length >= 4 &&
        !/^(?:=|拼音|注音|普通话|國語|国语|粤语|粵語|IPA|汉语拼音|漢語拼音)/.test(line),
    )
  const snippet = [...new Set(senses)].slice(0, 3).join(' · ').slice(0, 620)
  if (snippet.length < 6) return []
  return [
    { url, host: 'zh.wiktionary.org', title: entry.title, snippet, engine: '维基词典', kind: 'summary' },
  ]
}

const location = z.object({
  name: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  country: z.string().optional(),
  admin1: z.string().optional(),
})
const forecast = z.object({
  current: z.object({ time: z.string(), temperature_2m: z.number(), weather_code: z.number() }),
  daily: z.object({
    time: z.array(z.string()),
    temperature_2m_min: z.array(z.number()),
    temperature_2m_max: z.array(z.number()),
    weather_code: z.array(z.number()),
  }),
})
function conditions(code: number) {
  if (code === 0) return '晴'
  if ([1, 2].includes(code)) return '多云'
  if (code === 3) return '阴'
  if ([45, 48].includes(code)) return '有雾'
  if ([56, 57, 66, 67].includes(code)) return '冻雨'
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code)) return '有雨'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '有雪'
  if (code >= 95 && code <= 99) return '雷暴'
  return ''
}
// 城市来自用户明确输入的公开地名，不申请设备位置权限。
export async function publicForecast(
  place: { city: string; offset: number },
  fetcher: Fetcher,
  now: number,
  signal?: AbortSignal,
): Promise<Evidence[]> {
  const short = (s: string) => s.replace(/[市县区]$/, '')
  const args = new URLSearchParams({
    name: short(place.city),
    language: 'zh',
    count: '5',
    format: 'json',
  })
  const result = await readJSON(
    fetcher,
    'https://geocoding-api.open-meteo.com/v1/search?' + args,
    {},
    signal,
    5500,
  )
  const geo = z
    .object({ results: z.array(location).optional() })
    .parse(result)
    .results?.find((loc) => short(loc.name) === short(place.city))
  if (!geo) return []
  const params = new URLSearchParams({
    latitude: String(geo.latitude),
    longitude: String(geo.longitude),
    timezone: 'auto',
    forecast_days: '3',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code',
    current: 'temperature_2m,weather_code',
  })
  const url = 'https://api.open-meteo.com/v1/forecast?' + params
  const { daily, current } = forecast.parse(await readJSON(fetcher, url, {}, signal, 6300))
  const i = place.offset
  const date = daily.time[i]
  const day = Date.parse(daily.time[0] + 'T12:00:00Z')
  if (
    !date ||
    !Number.isFinite(day) ||
    Math.abs(day - now) > 27 * 3600000 ||
    Date.parse(date + 'T12:00:00Z') !== day + i * 86400000 ||
    !Number.isFinite(daily.temperature_2m_min[i]) ||
    !Number.isFinite(daily.temperature_2m_max[i])
  )
    return []
  const today =
    !i && current.time.startsWith(date + 'T')
      ? '当地 ' +
        current.time.slice(11, 16) +
        ' ' +
        conditions(current.weather_code) +
        ' ' +
        current.temperature_2m +
        '℃，'
      : ''
  const dayInfo = conditions(daily.weather_code[i])
  const snippet =
    today +
    '预计' +
    dayInfo +
    '，最低 ' +
    daily.temperature_2m_min[i] +
    '℃，最高 ' +
    daily.temperature_2m_max[i] +
    '℃。'
  return [
    {
      url,
      host: 'api.open-meteo.com',
      title: geo.name + '天气 · ' + date,
      snippet,
      kind: 'excerpt',
      date,
      engine: 'Open-Meteo · GeoNames',
    },
  ]
}
