// 检验真实组件、加密配对和增量传输。所有网络入口都在当前进程内截获。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { strToU8, zipSync } from 'fflate'
import { buildPhone } from '../server/phone.ts'
import { issueInvite } from '../server/access.ts'
import { phoneApp, makeLink } from '../src/core/relay.ts'
const engine = process.argv.includes('--webkit') ? webkit : chromium
const root = resolve('dist')
const assets = new Map(
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => {
      const path = resolve(f.parentPath, f.name)
      return [path.slice(root.length + 1).replaceAll('\\', '/'), path]
    }),
)
const host = 'https://demo.tunnelmole.net'
const invite = issueInvite()
const origin = new URL(phoneApp).origin
const messages = [],
  streams = [],
  errors = []
const api = buildPhone({
  invite,
  model: 'demo',
  apiKey: 'mock-credential',
  upstream: 'https://gateway.example/v1',
  vision: true,
  expiresAt: null,
  origins: [origin],
  fetcher: async (url, init) => {
    assert.equal(url, 'https://gateway.example/v1/chat/completions')
    const data = JSON.parse(init.body)
    assert.equal(data.stream, true)
    messages.push(data.messages)
    const state = { signal: init.signal }
    streams.push(state)
    const body = new ReadableStream({
      start(controller) {
        state.push = controller
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  },
})
const respond = (i, s, final = false) => {
  const stream = streams[i]
  const delta = JSON.stringify({ choices: [{ index: 0, delta: { content: s } }] })
  const done = final ? 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' : ''
  stream.push.enqueue(new TextEncoder().encode('data: ' + delta + '\n\n' + done))
  if (final) stream.push.close()
}
const browser = await engine.launch({
  headless: false,
  executablePath: engine === chromium ? process.env.CHROME_BIN : undefined,
})
try {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.name))
  const wait = async (condition) => {
    for (let n = 0; n < 300; n++) {
      if (condition()) return
      await page.waitForTimeout(20)
    }
    assert.fail('超时，模型请求数 ' + streams.length)
  }
  await page.route(/^https?:\/\//, async (route) => {
    const r = route.request()
    if (r.url().startsWith(phoneApp)) {
      const file = assets.get(r.url().slice(phoneApp.length) || 'index.html')
      assert.ok(file)
      return route.fulfill({ path: file })
    }
    if (r.url() !== host + '/v1/phone') {
      errors.push('意外请求')
      return route.abort()
    }
    const result = await api.inject({
      url: '/v1/phone',
      method: r.method(),
      headers: { ...r.headers(), origin },
      payload: r.postData() ?? undefined,
    })
    await route.fulfill({
      status: result.statusCode,
      headers: {
        'access-control-allow-origin': origin,
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST',
        'content-type': 'application/json',
      },
      body: result.payload,
    })
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const tap = async (name) => button(name).tap()
  const input = page.getByRole('textbox', { name: '消息', exact: true })
  const attach = async (name, file) => {
    await tap('添加与操作')
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), tap(name)])
    await picker.setFiles(file)
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  }
  const send = async (text, index) => {
    await input.fill(text)
    await page.waitForTimeout(80)
    await tap('发送')
    await page.waitForFunction(() => {
      const el = document.querySelector('.composer textarea')
      return document.activeElement !== el && !el.value
    })
    assert.equal(await page.locator('.composer .file-staged,.composer .picture-set').count(), 0)
    if (index !== undefined) await wait(() => streams.length === index + 1)
  }
  const finish = async (i, text) => {
    respond(i, text, true)
    await page.locator('.live-reply').waitFor({ state: 'hidden' })
    await page.getByText(text, { exact: true }).first().waitFor()
  }
  await page.goto(phoneApp)
  await tap('设置')
  await page.getByRole('button', { name: /配对电脑/ }).click()
  await page.locator('[placeholder="粘贴配对链接"]').fill(makeLink(host, invite))
  await tap('确认配对')
  await page.locator('.assistant-status.ready').waitFor()
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await page.locator('.toast').waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const input = document.querySelector('.composer textarea')
    input.addEventListener('focus', () =>
      document.documentElement.style.setProperty('--phone-height', '470px'),
    )
    input.addEventListener('blur', () =>
      document.documentElement.style.setProperty('--phone-height', '852px'),
    )
  })
  await input.tap()
  await input.fill('我在用中文输入法')
  await input.dispatchEvent('compositionstart', { data: '我在用中文输入法' })
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true })
  assert.equal(await input.inputValue(), '我在用中文输入法')
  await input.dispatchEvent('compositionend', { data: '我在用中文输入法' })
  await send('春游的第一版方案是去林场。', 0)
  await finish(0, '集合地点是蓝桥亭。')
  await send('主题改成郁金香，请给我三个建议。', 1)
  respond(1, '第一条是安排一个茶会。')
  await page.locator('.stream-body').filter({ hasText: '茶会' }).waitFor()
  await send('把地点、主题和第一个建议放在一起。', 2)
  await wait(() => streams[1].signal.aborted)
  const history = JSON.stringify(messages[2])
  for (const fact of ['蓝桥亭', '郁金香', '茶会', '未完成']) assert.ok(history.includes(fact), fact)
  await finish(2, '在蓝桥亭举办郁金香茶会。')
  await attach('图片', resolve(root, 'icons/icon-192.png'))
  await send('这是什么图案？', 3)
  assert.equal(await page.locator('.live-reply .picture-set.sent img').count(), 1)
  respond(3, '图片中的图案是')
  await page.locator('.stream-body').filter({ hasText: '图案是' }).waitFor()
  await input.fill('留给下一轮的草稿')
  await tap('停止生成')
  await wait(() => streams[3].signal.aborted)
  assert.equal(await input.inputValue(), '留给下一轮的草稿')
  await input.fill('')
  await attach('文件', {
    name: '活动.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('活动地点是青石门。'),
  })
  await send('文件里写了什么？', 4)
  assert.equal(await page.locator('.live-reply .file-sent').count(), 1)
  await input.fill('新草稿')
  await finish(4, '活动地点是青石门。')
  assert.equal(await input.inputValue(), '新草稿')
  await input.fill('')
  await tap('新对话')
  const csv =
    '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号\n2025-12-05 11:00:00,转账,本人,转账,支出,25.12,零钱,对方已收钱,wx-123\n2025-12-06 12:00:00,商户消费,保密店名,午餐,支出,19.10,零钱,支付成功,wx-234'
  await attach('文件', { name: '微信账单.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await send('这个可以吗？')
  await button('发送整表').waitFor()
  await tap('仅汇总')
  assert.equal(streams.length, 5)
  await tap('发送汇总')
  await wait(() => streams.length === 6)
  await finish(5, '这份账单可以按月核对。')
  const follow = '12月份的开销里哪些是自己转给自己的？'
  await send(follow)
  await tap('取消')
  await page.waitForFunction((q) => document.querySelector('.composer textarea').value === q, follow)
  await send(follow)
  await button('发送整表').waitFor()
  await tap('仅汇总')
  assert.equal(streams.length, 6)
  const preview = await page.locator('.ledger-preview').innerText()
  assert.match(preview, /标注本人.*25\.12/)
  assert.match(preview, /消费净额.*19\.10/)
  await tap('发送汇总')
  await wait(() => streams.length === 7)
  assert.equal(messages[6][1].content, preview)
  assert.doesNotMatch(JSON.stringify(messages.slice(5)), /保密店名|wx-123|wx-234/)
  await finish(6, '消费净额 19.10 元，另有一笔标注本人的转账。')
  await tap('新对话')
  const rows = Array.from({ length: 651 }, (_, i) => [
    '2025-02-01 10:00:00',
    '商户消费',
    '测试商店',
    '书签',
    '支出',
    '1.00',
    '零钱',
    '支付成功',
    'demo-' + (i + 1) + '-id',
    '备注-' + (i + 1) + '-止',
  ])
  const all = [
    [
      '交易时间',
      '交易类型',
      '交易对方',
      '商品',
      '收/支',
      '金额(元)',
      '支付方式',
      '当前状态',
      '交易单号',
      '备注',
    ],
    ...rows,
  ]
  const data = all
    .map(
      (cells) =>
        '<row>' + cells.map((c) => '<c t="inlineStr"><is><t>' + c + '</t></is></c>').join('') + '</row>',
    )
    .join('')
  const excel = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="urn:r"><sheets><sheet name="测试表" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData>' + data + '</sheetData></worksheet>'),
  })
  await attach('文件', {
    name: '样本.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(excel),
  })
  await send('你能看到完整文件吗')
  await button('发送整表').waitFor()
  assert.equal(await button('整表').getAttribute('aria-pressed'), 'true')
  const displayed = page.locator('dialog[open] .document-body')
  assert.match(await displayed.innerText(), /demo-1-id/)
  await tap('末页')
  assert.match(await displayed.innerText(), /demo-651-id/)
  await tap('仅汇总')
  assert.equal(await displayed.count(), 0)
  assert.doesNotMatch(await page.locator('dialog[open]').innerText(), /demo-|备注-65/)
  await tap('整表')
  const actual = []
  while (true) {
    actual.push(await displayed.textContent())
    if (await button('下一页').isDisabled()) break
    await tap('下一页')
  }
  assert.equal(streams.length, 7)
  assert.ok(actual.join('') === '【工作表 · 测试表】\n' + all.map((row) => row.join('\t')).join('\n'))
  await tap('发送整表')
  await wait(() => streams.length === 8)
  assert.ok(messages[7].some((m) => m.content === actual.join('')))
  await finish(7, '看到当前文件的全部可见行。')
  assert.match(await page.locator('.turn .file-details').last().innerText(), /已发整表/)
  await send('第 326 行的备注是什么？')
  await button('发送整表').waitFor()
  await tap('取消')
  assert.equal(streams.length, 8)
  await input.fill('')
  await tap('新对话')
  const txt = '第一段\n' + '这是一段虚构的报告内容。\n'.repeat(1750) + '全文结束'
  await attach('文件', { name: '长报告.txt', mimeType: 'text/plain', buffer: Buffer.from(txt) })
  await tap('预览文件 长报告.txt')
  assert.equal(await button('全文').getAttribute('aria-pressed'), 'true')
  await tap('节选')
  await tap('完成')
  await send('帮我读报告。', 8)
  assert.ok(messages[8].some((m) => m.content.includes('原文节选')))
  assert.ok(!messages[8].some((m) => m.content.includes(txt)))
  await finish(8, '已读获准的部分。')
  assert.deepEqual(errors, [])
  console.log(
    engine.name(),
    '单击发送、中文输入、打断续问、停止、图片与文件归位、整表与汇总、长文件选择通过',
  )
} finally {
  await browser.close()
  await api.close()
}
