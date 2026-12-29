// 检验真实组件、加密配对和增量传输。所有网络入口都在当前进程内截获。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { strToU8, zipSync } from 'fflate'
import { buildPhone } from '../server/phone.ts'
import { issueInvite } from '../server/access.ts'
import { phoneApp, makeLink } from '../src/core/relay.ts'
import { agentFixture, checkFileAgent } from './check-file-agent.mjs'
const fileTools = process.argv.includes('--tools')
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
let transcriptions = 0
const api = buildPhone({
  invite,
  model: 'demo',
  apiKey: 'mock-credential',
  upstream: 'https://gateway.example/v1',
  vision: true,
  fileTools,
  transcribe: async () => {
    transcriptions++
    return '模拟音频的口头约定在清风驿站。'
  },
  expiresAt: null,
  origins: [origin],
  fetcher: async (url, init) => {
    if (fileTools) return agentFixture(url, init)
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
  headless: process.env.MEWPA_HEADLESS === '1',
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
  if (fileTools)
    await checkFileAgent({ page, tap, button, send, attach, link: makeLink(host, invite), errors })
  else await checkLegacy()
  async function checkLegacy() {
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
    const follow = '重新发送汇总，12月份的开销里哪些是自己转给自己的？'
    await send(follow)
    await tap('取消')
    await page.waitForFunction((q) => document.querySelector('.composer textarea').value === q, follow)
    await send(follow)
    await button('发送汇总').waitFor()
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
          '<row>' +
          cells.map((c) => '<c t="inlineStr"><is><t>' + c + '</t></is></c>').join('') +
          '</row>',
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
    const clear = button('停止引用附件')
    await clear.waitFor()
    for (const q of [
      '我想问一下这个账单里哪一方面开销最大',
      '你看不到消费类型是吗',
      '但是账单里有店铺名啊',
      '确认查询',
      '每个类型都告诉我',
    ]) {
      const i = streams.length
      await send(q, i)
      assert.equal(await page.locator('dialog[open]').count(), 0)
      assert.equal(messages[i].filter((m) => m.content === actual.join('')).length, 1)
      assert.match(JSON.stringify(messages[i]), /看到当前文件的全部可见行/)
      assert.equal(messages[i].at(-1).content, q)
      await finish(i, '已核对第' + i + '轮。')
      assert.equal(await page.locator('.turn .file-sent').count(), 1)
    }
    await tap('停止引用附件')
    await send('每个类型都告诉我', 13)
    assert.doesNotMatch(
      JSON.stringify(messages[13]),
      /demo-326-id|测试商店|已核对第|看到当前文件的全部可见行/,
    )
    await finish(13, '已停止引用。')
    await tap('新对话')
    const txt = '第一段\n' + '这是一段虚构的报告内容。\n'.repeat(1750) + '全文结束'
    await attach('文件', { name: '长报告.txt', mimeType: 'text/plain', buffer: Buffer.from(txt) })
    await tap('预览文件 长报告.txt')
    assert.equal(await button('全文').getAttribute('aria-pressed'), 'true')
    await tap('节选')
    await tap('完成')
    await send('帮我读报告。', 14)
    assert.ok(messages[14].some((m) => m.content.includes('原文节选')))
    assert.ok(!messages[14].some((m) => m.content.includes(txt)))
    await finish(14, '已读获准的部分。')
    await send('还有呢', 15)
    assert.equal(messages[15][1].content, messages[14][1].content)
    respond(15, '还包括青禾计划。')
    await page.locator('.stream-body').filter({ hasText: '青禾计划' }).waitFor()
    await send('接着说', 16)
    assert.equal(messages[16][1].content, messages[14][1].content)
    assert.match(JSON.stringify(messages[16]), /青禾计划/)
    assert.match(JSON.stringify(messages[16]), /中断/)
    await finish(16, '继续介绍青禾计划。')
    await tap('新对话')
    assert.equal(await clear.count(), 0)
    await send('继续', 17)
    assert.doesNotMatch(JSON.stringify(messages[17]), /青禾计划|长报告|demo-326-id/)
    await finish(17, '这里是新对话。')
    await attach('图片', resolve(root, 'icons/icon-192.png'))
    await send('看一看', 18)
    await finish(18, '先看整体。')
    await send('右上角呢？', 19)
    assert.equal(messages[19][1].content[1].image_url.url, messages[18][1].content[1].image_url.url)
    assert.match(messages[19][1].content[0].text, /先看整体/)
    await finish(19, '右上角在这里。')
    assert.equal(await page.locator('.picture-set.sent img').count(), 1)
    await attach('文件', {
      name: '春游.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('目的地藏在蓝桥南门。'),
    })
    await send('帮我阅读行程', 20)
    await finish(20, '已经阅读行程。')
    const reopen = async (title) => {
      await page.reload()
      await page.locator('.assistant-status.ready').waitFor()
      await tap('对话历史')
      await page.locator('.hist-row').filter({ hasText: title }).locator('button').first().tap()
      await button('本对话附件').waitFor()
    }
    await reopen('继续')
    await send('目的地在哪儿？', 21)
    assert.match(JSON.stringify(messages[21]), /蓝桥南门/)
    await finish(21, '地点已经核对。')
    await send('再看看刚才的图片呢', 22)
    assert.equal(messages[22][1].content[1].image_url.url, messages[18][1].content[1].image_url.url)
    await finish(22, '又看到了图片。')
    await reopen('你能看到完整文件吗')
    assert.equal(await clear.count(), 0)
    await tap('本对话附件')
    await page.locator('dialog[open] button').filter({ hasText: '样本.xlsx' }).tap()
    await send('第326笔的备注是什么？', 23)
    assert.equal(messages[23].filter((m) => m.content === actual.join('')).length, 1)
    await finish(23, '备注已经核实。')
    await reopen('你能看到完整文件吗')
    await send('每个类型都告诉我', 24)
    assert.equal(messages[24].filter((m) => m.content === actual.join('')).length, 1)
    await finish(24, '继续核对分类。')
    await tap('对话历史')
    const row = page.locator('.hist-row').filter({ hasText: '你能看到完整文件吗' })
    await row.getByRole('button', { name: '删除对话' }).tap()
    await row.getByRole('button', { name: '删除', exact: true }).tap()
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    await page.reload()
    await tap('对话历史')
    await page.getByRole('dialog', { name: '对话历史' }).waitFor()
    assert.equal(await row.count(), 0)
    await tap('新建对话')
    await attach('文件', {
      name: '中断.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('玻璃瓶里有一只纸船。'),
    })
    await send('读中断用例', 25)
    respond(25, '有一只')
    await page.locator('.stream-body').filter({ hasText: '有一只' }).waitFor()
    await tap('停止生成')
    await page.locator('.interrupted').last().waitFor()
    await reopen('读中断用例')
    await send('刚才没讲完的是什么？', 26)
    assert.match(JSON.stringify(messages[26]), /玻璃瓶里有一只纸船/)
    assert.match(JSON.stringify(messages[26]), /回答中断/)
    await finish(26, '是纸船。')
    await tap('新对话')
    const wav = Buffer.alloc(32044)
    wav.write('RIFF')
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(16000, 24)
    wav.writeUInt32LE(32000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(32000, 40)
    // 使用非静音测试样本触发解码，模拟电脑只返回固定的虚构转写。
    for (let offset = 44; offset < wav.length; offset += 2)
      wav.writeInt16LE(offset % 160 < 80 ? 1024 : -1024, offset)
    await tap('添加与操作')
    const [audio] = await Promise.all([page.waitForEvent('filechooser'), tap('音频')])
    await audio.setFiles({ name: '虚构.wav', mimeType: 'audio/wav', buffer: wav })
    await tap('在电脑上转写')
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    assert.match(await input.inputValue(), /清风驿站/)
    await tap('发送')
    await wait(() => streams.length === 28)
    await finish(27, '知道了。')
    await reopen('模拟音频的口头约定')
    await send('具体地点呢？', 28)
    assert.match(JSON.stringify(messages[28]), /清风驿站/)
    assert.doesNotMatch(JSON.stringify(messages[28]), /data:audio|base64|虚构.wav/)
    assert.equal(transcriptions, 1)
    await finish(28, '清风驿站。')
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      '单击发送、打断续问、整表与汇总、连续追问、长文节选、图片与音频转写、停止引用、重开历史和删除验证通过',
    )
  }
} finally {
  await browser.close()
  await api.close()
}
