import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runAgent, stateLabel } from '../src/core/agent'
import { fresh } from '../src/core/state'
import { planQueries } from '../src/core/search'
import type { Fetcher } from '../src/core/http'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ResponseView } from '../src/ui/Turns'

const ledger = async () => null
const prompt = '世界上有没有杠精'
const wiki = (title: string, extract: string, url: string) =>
  Response.json({ query: { pages: [{ title, extract, fullurl: url }] } })
const dictionary = () =>
  wiki(
    '杠精',
    '== 汉语 ==\n=== 名词 ===\n杠精\n\n一种带批评意味的口语称呼。',
    'https://zh.wiktionary.org/wiki/1',
  )
test('聊天口语中的存在性问题提取检索对象，保留原问题且不采纳只匹配到“世界”的人物', async () => {
  assert.equal(planQueries(prompt)[0], '杠精')
  assert.equal(planQueries('请问，世界上真的存在独角兽吗？')[0], '独角兽')
  assert.equal(planQueries('有没有支持离线使用的记账软件？')[0], '支持离线使用的记账软件')
  const calls: string[] = []
  const { turn } = await runAgent(fresh(), prompt, {
    mode: 'web',
    ledger,
    fetcher: async (url) => {
      const u = new URL(String(url))
      calls.push(decodeURIComponent(u.href))
      if (u.hostname === 'zh.wiktionary.org') return dictionary()
      if (u.hostname === 'zh.wikipedia.org')
        return wiki(
          '某位艺人',
          '她曾在世界各地表演，与检索的主题无关。',
          'https://zh.wikipedia.org/wiki/Other',
        )
      return Response.json([])
    },
  })
  assert.equal(turn.question, prompt)
  assert.equal(turn.trace.queries[0], '杠精')
  assert.equal(turn.evidence[0]?.host, 'zh.wiktionary.org')
  assert.ok(!calls.join('').includes('世界上有没有'))
  assert.doesNotMatch(turn.answer, /艺人/)
  assert.equal(stateLabel(turn), '联网摘录')
})
test('百科限流且网页索引无匹配时，聊天自动切换词典，来源与失败记录同在', async () => {
  const { turn } = await runAgent(fresh(), prompt, {
    mode: 'deep',
    ledger,
    fetcher: async (url) => {
      const u = new URL(String(url))
      if (u.hostname === 'zh.wiktionary.org') return dictionary()
      if (u.hostname === 'api.mwmbl.org') return Response.json([])
      return new Response(null, { status: 429 })
    },
  })
  assert.ok(turn.trace.channels.some((c) => !c.ok))
  assert.match(turn.trace.warnings.join(''), /限流|429/)
  assert.match(turn.answer, /批评/)
  assert.doesNotMatch(turn.answer, /== 汉语/)
  assert.equal(turn.evidence[0].engine, '维基词典')
})
test('原问交给模型，关键词交给检索；短词失配与不可信条目不能混入资料', async () => {
  const v = fresh()
  Object.assign(v.settings, { useModel: true, endpoint: 'https://model.example/v1', model: 'mock' })
  let body = ''
  const fetcher: Fetcher = async (url, init) => {
    const u = new URL(String(url))
    if (u.hostname === 'model.example') {
      body = String(init?.body)
      return Response.json({ choices: [{ message: { content: '杠精是一种口语称呼 [1]。' } }] })
    }
    if (u.hostname === 'zh.wiktionary.org') return dictionary()
    if (u.hostname === 'api.mwmbl.org')
      return Response.json([
        { url: 'https://ads.example/x', title: '世界上', extract: '世界很大，谁都有不同见解。' },
      ])
    return Response.json({ query: { pages: [] } })
  }
  const { turn } = await runAgent(v, prompt, { ledger, mode: 'web', fetcher })
  assert.equal(turn.trace.method, 'grounded')
  assert.ok(body.includes(prompt))
  assert.ok(!body.includes('世界很大'))
})
test('手动联网明确区分服务失败、无匹配和本机隐私保护，不用默认本机状态掩盖查询', async () => {
  for (const status of [200, 503]) {
    const { turn } = await runAgent(fresh(), '青石海岸步道介绍', {
      mode: 'web',
      ledger,
      fetcher: async (url) => {
        if (status === 503) return new Response(null, { status })
        return Response.json(String(url).includes('mwmbl') ? [] : { query: { pages: [] } })
      },
    })
    assert.equal(stateLabel(turn), status === 200 ? '联网未找到结果' : '联网失败')
    assert.ok(turn.trace.queries.length)
    assert.notEqual(turn.trace.method, 'device')
    const html = renderToStaticMarkup(
      createElement(ResponseView, {
        v: fresh(),
        turn,
        saved: true,
        go: () => {},
        toast: () => {},
        change: async () => true,
        retry: () => {},
      }),
    )
    assert.match(html, /重新搜索/)
    assert.doesNotMatch(html, /本机处理|有帮助/)
  }
  let calls = 0
  const { turn } = await runAgent(fresh(), '帮我查一下我的公司资料', {
    mode: 'web',
    ledger,
    fetcher: async () => {
      calls++
      return Response.json([])
    },
  })
  assert.equal(calls, 0)
  assert.equal(stateLabel(turn), '隐私保护 · 未联网')
})
test('普通新闻问句提取为新闻汇总，保留近期条目，排除旧闻和未来时间', async () => {
  const now = Date.parse('2026-12-28T11:10:00Z')
  const { turn } = await runAgent(fresh(), '今天有什么新闻', {
    mode: 'web',
    ledger,
    now,
    fetcher: async (url) => {
      if (!String(url).includes('chinanews')) return Response.json({ query: { pages: [] } })
      return new Response(
        '<rss><channel>' +
          ['2026-12-28T11:00:00Z', '2023-05-01T12:00:00Z', '2027-01-01T00:00:00Z']
            .map(
              (date, i) =>
                '<item><title>大桥通车' +
                i +
                '</title><description>长江又一座大桥已经通车。</description><link>https://www.chinanews.com.cn/a/' +
                i +
                '</link><pubDate>' +
                date +
                '</pubDate></item>',
            )
            .join('') +
          '</channel></rss>',
      )
    },
  })
  assert.deepEqual(
    turn.evidence.map((s) => s.title),
    ['大桥通车0'],
  )
})
test('城市实时天气使用指定地点预报，不能把旧灾害百科当作今天的天气', async () => {
  const now = Date.parse('2026-12-28T01:00:00Z')
  const { turn } = await runAgent(fresh(), '今天北京天气怎么样', {
    mode: 'web',
    ledger,
    now,
    fetcher: async (url) => {
      const u = new URL(String(url))
      if (u.hostname === 'geocoding-api.open-meteo.com')
        return Response.json({
          results: [
            { name: '北京', latitude: 39.9, longitude: 116.4, admin1: '北京市', country: '中国' },
          ],
        })
      if (u.hostname === 'api.open-meteo.com')
        return Response.json({
          current: { time: '2026-12-28T09:00', temperature_2m: 2, weather_code: 0 },
          daily: {
            time: ['2026-12-28'],
            temperature_2m_min: [-1],
            temperature_2m_max: [5],
            weather_code: [1],
          },
        })
      return wiki('2023年京津冀暴雨灾害', '北京的历史暴雨记录', 'https://zh.wikipedia.org/wiki/Rain')
    },
  })
  assert.equal(turn.evidence[0]?.host, 'api.open-meteo.com')
  assert.match(turn.answer, /北京.*2\s*°?C|北京.*2℃/s)
  assert.doesNotMatch(turn.answer, /暴雨灾害/)
})

test('没有给出城市时先澄清，不把时间或不明确的位置交给地名接口', async () => {
  for (const question of ['今天天气怎么样', '明天天气如何', '这里的天气预报']) {
    let calls = 0
    const { turn } = await runAgent(fresh(), question, {
      mode: 'web',
      ledger,
      fetcher: async () => {
        calls++
        return Response.json([])
      },
    })
    assert.equal(calls, 0)
    assert.match(turn.answer, /城市/)
    assert.deepEqual(turn.evidence, [])
  }
})
test('配对聊天使用改写后的关键词，敏感词与历史不进入补查服务，给模型保留原问', async () => {
  const sent: { route: string; payload: any }[] = []
  const connection = { model: 'model', expiresAt: Date.now() + 86400000 }
  const { turn } = await runAgent(fresh(), prompt, {
    mode: 'web',
    ledger,
    relay: {
      ...connection,
      endpoint: 'https://host-demo.tunnelmole.net/v1',
      token: 'mew_s1_' + 'a'.repeat(43),
      since: Date.now(),
      transport: async (url, opts) => {
        const route = new URL(String(url)).pathname
        sent.push({ route, payload: JSON.parse(String(opts?.body)) })
        return Response.json(
          route.endsWith('/search')
            ? {
                connection,
                report: {
                  at: Date.now(),
                  queries: ['杠精'],
                  channels: [{ name: '中文百科', count: 0, ok: false }],
                  warnings: [],
                  evidence: [],
                },
              }
            : {
                connection,
                choices: [{ message: { content: '杠精是一种口语称呼 [1]。' }, finish_reason: 'stop' }],
              },
        )
      },
    },
    fetcher: async (url, opts) => {
      const target = new URL(String(url))
      assert.equal(target.hostname, 'zh.wiktionary.org')
      assert.equal(target.searchParams.get('titles'), '杠精')
      assert.equal(new Headers(opts?.headers).get('authorization'), null)
      return dictionary()
    },
  })
  assert.equal(sent[0].payload.query, '杠精')
  assert.equal(turn.trace.method, 'grounded')
  assert.match(sent[1].payload.messages[1].content, new RegExp(prompt))
})
