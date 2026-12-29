// 使用隔离的浏览器和虚构历史。所有请求由本地构建目录响应，页面不访问模型或外部网络。
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { fresh, emptyTrace } from '../src/core/state.ts'

const engine = process.argv.includes('--webkit') ? webkit : chromium
const profile = process.argv.includes('--profile')
const root = resolve(process.env.MEWPA_DIST || 'dist')
const origin = 'https://mobile.example/'
const files = new Map(
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => {
      const path = resolve(f.parentPath, f.name)
      return [path.slice(root.length + 1).replaceAll('\\', '/'), path]
    }),
)
assert.ok(files.has('index.html'), '请先运行 npm run build')
const browser = await engine.launch({
  headless: false,
  executablePath: engine === chromium ? process.env.CHROME_BIN : undefined,
})
try {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  })
  const failures = []
  let coreReady = false
  const mockModel = 'https://model.example/v1'
  const calls = []
  let modelAnswer = ''
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (url === mockModel + '/chat/completions') {
      const headers = {
        'access-control-allow-origin': new URL(origin).origin,
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST',
      }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      calls.push(route.request().postDataJSON().messages)
      return route.fulfill({
        headers,
        json: { choices: [{ message: { content: modelAnswer }, finish_reason: 'stop' }] },
      })
    }
    const asset = url.startsWith(origin) && files.get(url.slice(origin.length) || 'index.html')
    if (!asset) {
      failures.push('未授权的请求或文件缺失')
      return route.abort()
    }
    if (coreReady && asset.endsWith('.js')) {
      failures.push('常用界面仍在等待额外脚本')
      return route.abort()
    }
    return route.fulfill({ path: asset })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (err) => failures.push(err.message))
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const tap = (name) => button(name).tap()
  const turns = page.locator('.turn')
  const modal = page.locator('dialog[open]')
  const vault = fresh()
  const at = 1798400000000
  vault.chats = [
    {
      id: 'local-ui',
      at,
      turns: Array.from({ length: 120 }, (_, i) => ({
        id: 'sample-' + i,
        at: at + i,
        question: '请帮我校对第 ' + (i + 1) + ' 篇活动通知。',
        answer: '时间与地点已核对，请检查报名说明。',
        topic: 'chat',
        evidence: [],
        trace: { ...emptyTrace(at + i), method: 'model' },
      })),
    },
  ]
  if (!profile) {
    Object.assign(vault.settings, { useModel: true, endpoint: mockModel, model: 'demo' })
    for (const t of vault.chats[0].turns.slice(0, 9)) t.trace.queries = [t.question]
  }
  await page.goto(origin)
  await button('对话历史').waitFor()
  await page.evaluate(
    (v) =>
      new Promise((ok, fail) => {
        const req = indexedDB.open('mewpa-vault')
        req.onerror = () => fail(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('local', 'readwrite')
          tx.objectStore('local').put(v, 'device')
          tx.oncomplete = () => {
            db.close()
            ok()
          }
          tx.onabort = () => fail(tx.error)
        }
      }),
    vault,
  )
  await page.reload()
  await tap('对话历史')
  await page.locator('.hist-row > button').first().tap()
  await turns.last().waitFor()
  await page.waitForTimeout(600)
  if (profile) {
    assert.equal(engine, chromium, '性能采样仅使用 Chromium')
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    // 只在触发时采样，等待实际控件。第二个动画帧作为绘制机会的近似，不等于真机上屏时间。
    async function measure(trigger, selector, show) {
      await page.evaluate(
        ({ selector, show }) => {
          delete window.timing
          document.addEventListener(
            'click',
            () => {
              const start = performance.now()
              const observer = new MutationObserver(() => {
                if (!!document.querySelector(selector) !== show) return
                observer.disconnect()
                const ready = performance.now() - start
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    window.timing = [Math.round(ready), Math.round(performance.now() - start)]
                  }),
                )
              })
              observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['open'],
              })
            },
            { once: true, capture: true },
          )
        },
        { selector, show },
      )
      await trigger.tap()
      await page.waitForFunction(() => window.timing)
      const timing = await page.evaluate(() => window.timing)
      await page.waitForTimeout(show ? 400 : 160)
      return timing
    }
    const samples = {}
    async function group(name, target, selector) {
      const results = []
      for (let i = 0; i < 6; i++) {
        const open = await measure(target, 'dialog[open] ' + selector, true)
        const close = await measure(button('关闭'), 'dialog[open]', false)
        results.push({ open, close })
      }
      samples[name] = results
    }
    await group('添加与操作', button('添加与操作'), '.tool-grid button[aria-label="文件"]')
    await group('回答方式', page.locator('.mode'), '.mode-row')
    await tap('月簿')
    await button('记一笔').waitFor()
    await page.waitForTimeout(500)
    await group('记一笔', button('记一笔'), '.ml-dialog-body form')
    console.log(JSON.stringify(samples))
  } else {
    coreReady = true
    assert.equal(await turns.count(), 12, '初次仅挂载最近 12 轮')
    const first = await page.evaluate(() => {
      const chat = document.querySelector('.chat-log')
      chat.scrollTop = 100
      const message = chat.querySelector('.turn')
      return {
        text: message.querySelector('.question').textContent,
        top: message.getBoundingClientRect().top,
      }
    })
    await page.waitForFunction(() => document.querySelectorAll('.turn').length === 24)
    const top = await page
      .getByText(first.text, { exact: true })
      .evaluate((el) => el.closest('.turn').getBoundingClientRect().top)
    assert.ok(Math.abs(top - first.top) <= 2, '前插历史后阅读位置跳动')
    for (let count = 36; count <= 120; count += 12) {
      await page.locator('.chat-log').evaluate((el) => {
        el.scrollTop = 0
      })
      await page.waitForFunction((n) => document.querySelectorAll('.turn').length === n, count)
    }
    assert.equal(new Set(await page.locator('.turn .question').allTextContents()).size, 120)
    await turns.last().scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      document.addEventListener(
        'pointerdown',
        (event) => {
          const key = event.target.closest('button')
          window.pressed = key?.hasAttribute('data-press') && Number(getComputedStyle(key).opacity) < 1
        },
        { once: true },
      )
    })
    await tap('添加与操作')
    await button('文件').waitFor()
    assert.ok(await page.evaluate(() => window.pressed), '按下同一帧应有视觉反馈')
    await tap('关闭')
    await page.locator('.mode').tap()
    assert.equal(await page.locator('.mode-row').count(), 3)
    assert.doesNotMatch(await modal.innerText(), /仅本机|优先核对多个来源/)
    await page.locator('.mode-row').last().tap()
    assert.equal(await page.locator('.mode').innerText(), '深搜')
    assert.equal(await page.locator('.chat-log .actions').count(), 1)
    const previous = turns.nth(118)
    await previous.getByRole('button', { name: '回答操作' }).tap()
    await previous.getByRole('button', { name: '复制回答' }).waitFor()
    await previous.getByRole('button', { name: '回答操作' }).tap()
    await tap('反馈与调整回答习惯')
    await tap('有帮助')
    await page.getByText('已认可', { exact: true }).waitFor()
    await page.evaluate(() => {
      for (const name of ['月簿', '搜索', '记忆', '助手']) {
        document.querySelector('nav [aria-label="' + name + '"]').click()
      }
    })
    await page.locator('.chat-log').waitFor()
    assert.equal(await page.locator('nav [aria-current]').getAttribute('aria-label'), '助手')
    await tap('搜索')
    const recent = page.locator('.research button.line-link').filter({ hasText: '请帮我校对第' })
    await recent.first().waitFor()
    assert.equal(await recent.count(), 8)
    await recent.first().tap()
    await page.locator('.research .panel.result .answer-body').waitFor()
    await tap('助手')
    await tap('设置')
    await tap('返回')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const width of [320, 345, 360, 366, 375, 390, 393, 430]) {
      const height = width < 365 ? 568 : 852
      await page.setViewportSize({ width, height })
      // WebKit 先更新窗口尺寸，再派发可见视口变化。等应用响应后再量聊天区。
      await page.waitForFunction(
        (h) => Math.abs(document.querySelector('.shell').clientHeight - h) <= 1,
        height,
      )
      const fits = await page
        .locator('.compose-actions')
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            [...el.querySelectorAll('button')].every((b) => b.offsetHeight >= 44 && b.offsetWidth >= 44),
        )
      assert.ok(fits, '输入栏按钮挤压或溢出，宽度 ' + width)
      const bounds = await page.evaluate(() => {
        const bar = document.querySelector('.bar')
        const nav = document.querySelector('nav')
        const targets = [...document.querySelectorAll('.bar button,nav button,.actions button')]
        const log = document.querySelector('.chat-log')
        return (
          bar.scrollWidth <= bar.clientWidth + 1 &&
          log.clientHeight >= innerHeight * (innerHeight <= 600 ? 0.65 : 0.75) &&
          nav.offsetHeight <= 48 &&
          nav.querySelectorAll('button').length === 4 &&
          nav.querySelectorAll('button span').length === 1 &&
          targets.every((el) => el.offsetWidth >= 44 && el.offsetHeight >= 44)
        )
      })
      assert.ok(bounds, '导航、聊天可见区域或点击范围异常，宽度 ' + width)
    }
    await tap('新对话')
    const input = page.getByRole('textbox', { name: '消息' })
    const send = async (text) => {
      await input.fill(text)
      await tap('发送')
    }
    await send('记一笔蓝桥咖啡 19.36 元')
    await tap('确认记账')
    await page
      .getByText(/已记入月簿/)
      .first()
      .waitFor()
    assert.equal(calls.length, 0)
    await page.locator('.mode').tap()
    await page.locator('.mode-row').last().tap()
    modelAnswer = JSON.stringify({ action: 'reply', text: '只会看到你确认的部分。' })
    await send('我现在的月簿你能看到吗')
    await page.getByText('只会看到你确认的部分。', { exact: true }).waitFor()
    assert.equal(calls.length, 1)
    assert.doesNotMatch(await turns.last().innerText(), /本机处理|19\.36|净支出|模型回答/)
    assert.equal(await modal.count(), 0)
    const day = await page.evaluate(() => {
      const n = new Date()
      return [n.getFullYear(), n.getMonth() + 1, n.getDate()]
        .map((v) => String(v).padStart(2, '0'))
        .join('-')
    })
    modelAnswer = JSON.stringify({ action: 'query', from: day, to: day, group: 'total', metric: 'net' })
    const question = '今天的净支出是多少？'
    await send(question)
    await button('确认发送').waitFor()
    const preview = await page.locator('.ledger-preview').innerText()
    assert.match(preview, /19\.36/)
    assert.equal(calls.length, 2)
    await tap('取消')
    await page.waitForFunction((q) => document.querySelector('.composer textarea').value === q, question)
    assert.equal(calls.length, 2)
    await tap('发送')
    await button('确认发送').waitFor()
    assert.equal(calls.length, 3)
    assert.doesNotMatch(JSON.stringify(calls), /19\.36|蓝桥咖啡/)
    modelAnswer = '净支出 19.36 元。'
    await tap('确认发送')
    await page.getByText(modelAnswer, { exact: true }).waitFor()
    assert.equal(calls.length, 4)
    assert.equal(calls[3][1].content, preview)
    assert.doesNotMatch(JSON.stringify(calls), /蓝桥咖啡/)
    await page.locator('.mode').tap()
    await page.locator('.temporary').tap()
    await page.locator('.chat-log .welcome').waitFor()
    assert.match(await page.locator('.mode').getAttribute('aria-label'), /临时/)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.evaluate(() => document.documentElement.style.setProperty('--safe-top', '48px'))
    await tap('记忆')
    await page.locator('.library-chips button').last().tap()
    await tap('历史版本')
    assert.ok(
      await page.locator('.personal-library').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    await tap('月簿')
    await tap('记一笔')
    // 同时覆盖窗口实际变矮和仅可见区域变矮的软键盘行为。
    const reachable = () =>
      modal.evaluate((el) => {
        el.scrollTop = el.scrollHeight
        const head = el.querySelector('.ml-dialog-head').getBoundingClientRect()
        const save = el.querySelector('form .ml-primary').getBoundingClientRect()
        return (
          el.scrollWidth <= el.clientWidth + 1 &&
          head.top >= 48 &&
          save.top >= head.bottom &&
          save.bottom <= 384
        )
      })
    await page.evaluate(() => document.documentElement.style.setProperty('--phone-height', '383px'))
    assert.ok(await reachable(), '键盘覆盖页面后，表单仍需在可见区域内')
    await page.setViewportSize({ width: 320, height: 383 })
    assert.ok(await reachable(), '矮视口要能滚动到保存按钮并保留关闭入口')
    assert.ok(
      await page.evaluate(() => document.getAnimations().every((a) => a.playState !== 'running')),
    )
    await tap('关闭')
    await modal.waitFor({ state: 'hidden' })
  }
  assert.deepEqual(failures, [])
  if (!profile)
    console.log(engine.name(), '通过长对话、紧凑导航、临时对话、月簿授权、检索历史、反馈和键盘检查')
} finally {
  await browser.close()
}
