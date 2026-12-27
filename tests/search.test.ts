import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, type Evidence } from '../src/core/state'
import {
  webSearch,
  planQueries,
  safeLink,
  checkCitations,
  cleanText,
  domainKey,
  formatEvidence,
  trustedEndpoint,
} from '../src/core/search'

const rich: Evidence[] = [
  {
    title: '月球半径',
    host: 'example.org',
    url: 'https://example.org/moon',
    engine: '测试',
    kind: 'excerpt',
    snippet: '月球的平均半径为 1737.4 千米。',
  },
  {
    title: '海王星',
    host: 'demo.org',
    url: 'https://demo.org/a',
    engine: '测试',
    kind: 'excerpt',
    snippet: '海王星发现于 1846 年。',
  },
]
test('按实体拆分检索，没有第二个实体时不能凭空构造', () => {
  const qs = planQueries('请联网搜索，对比上海和北京的公共交通票价', true)
  assert.ok(qs.some((q) => q.includes('上海') && !q.includes('北京')))
  assert.ok(qs.some((q) => q.includes('北京') && !q.includes('上海')))
  assert.equal(planQueries('在网上查一下上海人口', false).length, 1)
  assert.deepEqual(planQueries('不要联网，只用我给的资料', true), [])
  assert.deepEqual(planQueries('查询我的验证码 722198', true), [])
})
test('只让合法站点显示为链接，拦截回环地址、伪协议和认证信息', () => {
  for (const url of [
    'javascript:alert(1)',
    'file:///tmp',
    'https://a:b@foo.com/x',
    'http://127.0.0.1:9000',
    'http://[::1]',
    'http://10.0.1.8',
    'http://foo.local',
    'https://0x7f000001/',
  ])
    assert.equal(safeLink(url), null)
  assert.equal(safeLink('https://example.com/a?utm_source=test&id=3#ok'), 'https://example.com/a?id=3')
  assert.equal(domainKey('news.example.com.cn'), 'example.com.cn')
  assert.throws(() => trustedEndpoint('http://outside.com'))
  assert.throws(() => trustedEndpoint('https://name:password@outside.com/api'))
  assert.equal(trustedEndpoint('https://example.org/v1/'), 'https://example.org/v1')
})
test('只接受能逐句核对来源、数字的回答，修正前不能注入指定网址', () => {
  assert.equal(checkCitations('月球的平均半径为 1737.4 千米 [1]。', rich), '')
  assert.equal(checkCitations('月球的平均半径为 1737.4 千米。[1]', rich), '')
  for (const s of [
    '月球半径为 1780 千米 [1]。',
    '月球半径为 1737.4 千米 [2]。',
    '月球半径为 1737.4 千米 [9]。',
    '月球半径为 1737.4 千米 [1]。海王星发现于 1846 年。',
    'https://bad.org/ [1]',
    '[1]',
  ])
    assert.ok(checkCitations(s, rich), s)
  assert.ok(!cleanText('<b>星球</b><script>alert(1)</script> [10]').includes('alert'))
  assert.ok(formatEvidence(rich).includes('1737.4'))
})
test('多个实际 HTTP 请求并发，某个源失败其余仍可用，跟踪覆盖并去重', async () => {
  const seen: URL[] = []
  const fetcher = async (input: RequestInfo | URL, opts?: RequestInit) => {
    const u = new URL(String(input))
    seen.push(u)
    assert.equal(opts?.credentials, 'omit')
    assert.equal(opts?.redirect, 'error')
    if (u.hostname === 'api.mwmbl.org')
      return Response.json(
        ['a', 'a?utm_source=site'].map((v) => ({
          url: 'https://moon.example/' + v,
          title: [{ value: '月球' }],
          extract: [{ value: '月球是一颗天然卫星。' }],
        })),
      )
    if (u.hostname.endsWith('wikipedia.org'))
      return Response.json({
        query: {
          pages: [
            {
              title: '月球',
              index: 1,
              extract: '月球是地球的卫星。',
              fullurl: 'https://zh.wikipedia.org/wiki/珠',
            },
          ],
        },
      })
    return new Response('', { status: 503 })
  }
  const v = fresh()
  const a = await webSearch('月球的轨道', v.settings, { fetcher, deep: true })
  assert.ok(seen.length >= 2 && seen.length <= 8)
  assert.equal(a.evidence.filter((s) => s.host === 'moon.example').length, 1)
  assert.ok(a.evidence.some((s) => s.host === 'zh.wikipedia.org'))
  assert.ok(a.channels.some((c) => c.ok))
  const n = seen.length
  await assert.rejects(webSearch('我的银行卡号码是1234567890123', v.settings, { fetcher }))
  assert.equal(seen.length, n)
})
test('限流和空结果不会变为搜索成功，不发送密钥给其他平台', async () => {
  const fetcher = async (_u: RequestInfo | URL, opts?: RequestInit) => {
    assert.ok(!JSON.stringify(opts?.headers ?? {}).includes('private'))
    return new Response('', { status: 429 })
  }
  const v = fresh()
  const a = await webSearch('天文观测', v.settings, { fetcher, key: 'private' })
  assert.equal(a.evidence.length, 0)
  assert.ok(a.warnings.length > 0)
})

test('属性查询先找实体，只解析精确词条的公开表格，不跟随页面上的链接', async () => {
  const seen: URL[] = []
  const fetcher = async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    seen.push(u)
    if (u.hostname === 'api.mwmbl.org') return Response.json([])
    if (u.searchParams.get('action') === 'parse')
      return Response.json({
        parse: {
          title: '木星',
          text: '<table><tr><th>平均半径</th><td>69,911 km<sup>11</sup><img src="https://bad.test/"></td></tr><tr><th>赤道半径</th><td>7 km</td></tr></table>',
        },
      })
    if (u.searchParams.get('gsrsearch') === '木星')
      return Response.json({
        query: { pages: [{ title: '木星', extract: '木星是太阳系的行星之一。' }] },
      })
    return Response.json({ query: { pages: [{ title: '半径', extract: '半径是圆心到圆周的距离。' }] } })
  }
  const a = await webSearch('木星的平均半径是多少？', fresh().settings, { fetcher })
  assert.match(a.evidence[0].snippet, /平均半径.*69,911 km/)
  assert.equal(a.evidence[0].title, '木星')
  assert.ok(!a.evidence[0].snippet.includes('11</'))
  assert.ok(seen.length <= 8 && seen.every((u) => !u.hostname.includes('bad.test')))
})
test('论文频道不把“论文”本身作为相关命中，明确区分出版记录与摘要', async () => {
  const a = await webSearch('OceanMap 论文', fresh().settings, {
    fetcher: async (input) => {
      const u = new URL(String(input))
      if (u.hostname === 'api.datacite.org')
        return Response.json({
          data: [
            {
              id: '10.48550/arxiv.2101.12345',
              attributes: {
                titles: [{ title: 'OceanMap: Mapping the ocean' }],
                descriptions: [
                  { description: 'This study describes OceanMap.', descriptionType: 'Abstract' },
                ],
              },
            },
          ],
        })
      if (u.hostname === 'api.crossref.org')
        return Response.json({
          message: {
            items: [
              {
                title: ['不相关论文'],
                URL: 'https://example.org/book',
                abstract: '历史研究论文集第二辑',
              },
            ],
          },
        })
      if (u.hostname === 'api.mwmbl.org') return Response.json([])
      return Response.json({ query: { pages: [] } })
    },
  })
  assert.equal(a.evidence.length, 1)
  assert.equal(a.evidence[0].engine, 'DataCite')
  assert.equal(a.evidence[0].kind, 'paper')
  assert.ok(a.queries.every((q) => !q.includes('论文')))
})
test('仅用于指示新闻时效的词不产生孤立搜索词，未来与过期来源不可作为近一周证据', async () => {
  const v = fresh()
  v.settings.search = 'searxng'
  v.settings.indexUrl = 'https://search.example.org/'
  const fetcher = async (input: RequestInfo | URL) => {
    if (new URL(String(input)).hostname !== 'search.example.org')
      return Response.json({ query: { pages: [] } })
    return Response.json({
      results: ['2024-03-01', '2025-01-01', '2024-12-24'].map((date, i) => ({
        url: 'https://news.example/' + i,
        title: '近期火箭发射' + i,
        content: '火箭发射进展和任务记录',
        publishedDate: date,
      })),
    })
  }
  const q = await webSearch('最近一周火箭发射新闻', v.settings, {
    fetcher,
    now: Date.parse('2024-12-27'),
  })
  assert.deepEqual(
    q.evidence.map((s) => s.date),
    ['2024-12-24'],
  )
})

test('同值千分位和小数末尾零不是事实冲突，非原文网站不可由模型自行补入', () => {
  const sample = { ...rich[0], snippet: '实测半径 1,737.10 公里。' }
  assert.equal(checkCitations('实测半径 1737.1 公里 [1]。', [sample]), '')
  assert.ok(checkCitations('实测半径 4,737.1 公里 [1]。', [sample]))
  assert.ok(checkCitations('查看实测半径 www.example.net [1]。', [sample]))
})

test('实时新闻源不把用户查询拼进固定订阅地址，不使用多词条禁用的修订参数', async () => {
  const feed =
    '<?xml version="1.0"?><rss><channel><item><title>深海观测</title><description><![CDATA[<p>深海实验室传来新数据。</p>]]></description><link>https://www.chinanews.com.cn/xx/sea.html</link><pubDate>Fri, 27 Nov 2026 11:00:00 +0800</pubDate></item></channel></rss>'
  const urls: URL[] = []
  const fetcher = async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    urls.push(u)
    if (u.hostname === 'www.chinanews.com.cn') return new Response(feed)
    return Response.json({ query: { pages: [] } })
  }
  const result = await webSearch('深海新闻', fresh().settings, {
    fetcher,
    now: Date.parse('2026-11-27T12:00:00Z'),
  })
  assert.ok(urls.every((u) => u.searchParams.get('rvdir') !== 'newer'))
  assert.ok(urls.some((u) => u.hostname === 'www.chinanews.com.cn' && !u.search))
  assert.equal(result.evidence[0].title, '深海观测')
  assert.ok(result.evidence[0].snippet.includes('实验室'))
  assert.equal(result.evidence[0].kind, 'news')
})
test('自选 RSS、Atom 限定地址，只解析有日期的同站条目，拒绝 XML 外部实体', async () => {
  const { parseFeed, publicFeedUrl } = await import('../src/core/feeds')
  const url = 'https://journal.example/rss.xml'
  for (const bad of [
    'https://10.0.0.3/rss',
    'https://root@a.example/feed',
    'http://example.org/feed',
    'https://a.example/rss?token=1',
  ])
    assert.throws(() => publicFeedUrl(bad))
  const atom =
    '<feed><entry><title>真实记录</title><summary>真实记录的新进展。</summary><link href="/entry/1"/><published>2026-11-27T03:00:00Z</published></entry></feed>'
  assert.equal((await parseFeed(url, atom))[0].url, 'https://journal.example/entry/1')
  assert.equal(
    (await parseFeed(url, atom.replace('/entry/1', 'https://outside.example/entry'))).length,
    0,
  )
  await assert.rejects(parseFeed(url, '<!DOCTYPE test>' + atom))
})
test('主题须与具体航天词相关，不用英语航天消息替代其他中文新闻', async () => {
  const fake = async (u: RequestInfo | URL) =>
    String(u).includes('spaceflightnewsapi.net')
      ? Response.json({
          results: [
            {
              title: 'A space launch',
              summary: 'Crewed space station experiment.',
              url: 'https://space.example/news',
              published_at: '2026-11-27T03:00:00Z',
            },
          ],
        })
      : Response.json({ query: { pages: [] } })
  const now = Date.parse('2026-11-27T09:00:00Z')
  assert.equal(
    (await webSearch('航天新闻', fresh().settings, { fetcher: fake, now })).evidence[0].title,
    'A space launch',
  )
  assert.equal(
    (await webSearch('教育新闻', fresh().settings, { fetcher: fake, now })).evidence.length,
    0,
  )
})

test('短实体的规范词条重定向排在包含原词的机构之前', async () => {
  const fetcher = async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    if (u.hostname === 'api.mwmbl.org') return Response.json([])
    if (u.searchParams.get('titles') === '江南古城')
      return Response.json({
        query: {
          redirects: [{ from: '江南古城', to: '古城' }],
          pages: [{ title: '古城', extract: '古城是位于江南的一座历史名城。' }],
        },
      })
    return Response.json({
      query: {
        pages: [
          { title: '江南古城管理委员会', extract: '江南古城管理委员会负责江南古城旅游工作的管理。' },
        ],
      },
    })
  }
  const result = await webSearch('江南古城', fresh().settings, { fetcher })
  assert.equal(result.evidence[0].title, '古城')
  assert.ok(result.channels.length <= 8)
})
test('航天机构新闻只从指定发布源获取，限定域名与发布时间', async () => {
  const fetcher = async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    if (u.hostname === 'www.nasa.gov' && u.pathname.startsWith('/wp-json/'))
      return Response.json([
        {
          title: { rendered: 'NASA space mission' },
          link: 'https://www.nasa.gov/news/1',
          date_gmt: '2026-11-27T01:00:00',
          excerpt: { rendered: '<p>NASA announced a space mission.</p>' },
        },
        {
          title: { rendered: 'NASA space mission' },
          link: 'https://bad.example/news/2',
          date_gmt: '2026-11-27T01:00:00',
          excerpt: { rendered: 'NASA space mission malicious redirection' },
        },
      ])
    return Response.json({ query: { pages: [] } })
  }
  const res = await webSearch('航天新闻', fresh().settings, {
    fetcher,
    now: Date.parse('2026-11-27T10:00:00Z'),
  })
  assert.deepEqual(
    res.evidence.map((v) => v.host),
    ['www.nasa.gov'],
  )
})
test('研究模式优先展示对应论文记录，避免同名聚合站抢占第一位', async () => {
  const fetcher = async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    if (u.hostname === 'api.mwmbl.org')
      return Response.json([
        {
          title: 'OceanMap',
          url: 'https://statistics.example/software',
          extract: 'OceanMap web visits. OceanMap ranking for tools.',
        },
      ])
    if (u.hostname === 'api.crossref.org')
      return Response.json({
        message: {
          items: [
            {
              title: ['OceanMap in coastal areas'],
              URL: 'https://doi.org/10.1000/182',
              abstract: 'Tracking coastal fisheries.',
            },
          ],
        },
      })
    return Response.json({ query: { pages: [] } })
  }
  const result = await webSearch('OceanMap 论文', fresh().settings, { fetcher })
  assert.equal(result.evidence[0].engine, 'Crossref')
})
