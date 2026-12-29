// 隔离站点交替提供两套资源，模拟缓存更新、损坏内容和断网，不启动配对或模型服务。
import { chromium, webkit } from 'playwright'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { descriptor } from './webRelease.ts'

const engine = process.argv.includes('--webkit') ? webkit : chromium
const initial = new Map()
for (const file of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue
  const path = join(file.parentPath, file.name)
  initial.set(relative('dist', path).replaceAll('\\', '/'), readFileSync(path))
}
const old = initial.get('release.txt').toString().split('\n')[3]
const digest = (data, format = 'hex') => createHash('sha256').update(data).digest(format)
function candidate(version) {
  const next = new Map(initial)
  next.delete('sw.js')
  next.delete('release.txt')
  const build = digest(old + version).slice(0, 18)
  const html = initial
    .get('index.html')
    .toString()
    .replace(old, build)
    .replace(/data-release="[^"]*"/, 'data-release="' + version + '"')
  next.set('index.html', Buffer.from(html))
  next.set('release.txt', Buffer.from(descriptor(version, 1, build, next)))
  const integrity = Object.fromEntries(
    [...next].map(([name, bytes]) => [name, 'sha256-' + digest(bytes, 'base64')]),
  )
  const config =
    'const FILES=' +
    JSON.stringify([...next.keys()]) +
    ', VERSION="' +
    build +
    '", RELEASE="' +
    version +
    '", INTEGRITY=' +
    JSON.stringify(integrity) +
    ';\n'
  next.set('sw.js', Buffer.from(config + readFileSync('scripts/worker.js', 'utf8')))
  return { next, build }
}

const app = Fastify({ logger: false })
let site = initial,
  offline = false
app.get('/app/*', (req, res) => {
  if (offline) return res.code(503).send()
  const path = req.url.slice(5) || 'index.html'
  const body = site.get(path)
  if (!body) return res.code(404).send()
  const mime = {
    html: 'text/html',
    js: 'text/javascript',
    mjs: 'text/javascript',
    css: 'text/css',
    svg: 'image/svg+xml',
    png: 'image/png',
    txt: 'text/plain',
    webmanifest: 'application/manifest+json',
  }
  return res
    .type(mime[path.split('.').at(-1)] || 'application/octet-stream')
    .header('Cache-Control', 'no-store')
    .send(body)
})
const base = (await app.listen({ host: '127.0.0.1', port: 0 })) + '/app/'
let browser
try {
  browser = await engine.launch({
    headless: false,
    executablePath: engine === chromium ? process.env.CHROME_BIN : undefined,
  })
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    serviceWorkers: 'allow',
  })
  page.setDefaultTimeout(18000)
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const status = page.locator('.app-version button')
  const version = () => page.locator('meta[name="mewpa-build"]').getAttribute('content')
  const draft = page.getByRole('textbox', { name: '消息', exact: true })
  await page.goto(base)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await draft.fill('未发送的虚构草稿')
  await button('设置').tap()
  await status.waitFor()
  const broken = candidate('99.0.0-preview.1')
  site = broken.next
  site.set('index.html', Buffer.from('损坏的资源'))
  await status.tap()
  await button('重试更新').waitFor()
  assert.equal(await version(), old)
  assert.ok(
    await page.evaluate(
      (id) => caches.keys().then((keys) => keys.some((k) => k.endsWith(':' + id))),
      old,
    ),
  )
  const good = candidate('99.0.0-preview.2')
  site = good.next
  await status.tap()
  await button('下次打开生效').waitFor()
  assert.ok(await status.isDisabled())
  assert.equal(await version(), old)
  await button('返回').tap()
  assert.equal(await draft.inputValue(), '未发送的虚构草稿')
  await draft.fill('')
  await button('设置').tap()
  await button('立即更新').tap()
  await page.waitForFunction(
    (id) => document.querySelector('meta[name="mewpa-build"]')?.content === id,
    good.build,
  )
  await draft.waitFor()
  offline = true
  await page.reload()
  await draft.waitFor()
  assert.equal(await version(), good.build)
  console.log('通过', engine.name(), '坏包拒绝、草稿保留、主动切换和离线启动')
} finally {
  await browser?.close()
  await app.close()
}
