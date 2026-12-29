import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { consumePair, phoneApp } from '../src/core/relay'

const hash = '#connect=sample.tunnelmole.net.mew_i1_' + 'w'.repeat(43)
function surface(preexisting: boolean) {
  const links: string[] = [],
    removed: string[] = []
  const listeners: Record<string, (ev: { waitUntil: (p: Promise<unknown>) => void }) => void> = {}
  const others = [
    'https://deng-jiehui.github.io/other/' + hash,
    phoneApp + '#ledger',
    phoneApp + '#memory',
    phoneApp + '#chat',
    phoneApp + '#pair=???',
  ]
  const clients = [...others, phoneApp + hash].map((url) => ({
    url,
    navigate: async (to: string) => {
      links.push(to)
    },
  }))
  const oldKey = 'mewpa:' + phoneApp + ':old'
  const self = {
    registration: { scope: phoneApp },
    addEventListener: (name: string, fn: typeof listeners.install) => {
      listeners[name] = fn
    },
    clients: { claim: async () => {}, matchAll: async () => clients },
    skipWaiting: async () => {},
  }
  const caches = {
    keys: async () => [...(preexisting ? [oldKey] : []), 'mewpa:' + phoneApp + ':new', 'other-app'],
    delete: async (k: string) => removed.push(k),
    open: async () => ({ addAll: async () => {}, keys: async () => [] }),
  }
  runInNewContext(readFileSync(new URL('../scripts/worker.js', import.meta.url), 'utf8'), {
    self,
    URL,
    Request,
    FILES: ['index.html'],
    VERSION: 'new',
    caches,
  })
  async function fire(event: string) {
    let job: Promise<unknown> | undefined
    listeners[event]({
      waitUntil: (p) => {
        job = p
      },
    })
    await job
  }
  return { links, removed, oldKey, fire }
}
test('已缓存旧首页的设备只重新打开未处理的配对标签，不刷新月簿或其他站点', async () => {
  const page = surface(true)
  await page.fire('install')
  await page.fire('activate')
  assert.deepEqual(page.removed, [page.oldKey])
  assert.equal(page.links.length, 1)
  assert.ok(consumePair(new URL(page.links[0]), () => {}))
  assert.equal(new URL(page.links[0]).search, '')
})
test('全新安装不重新导航，避免中断已开始的配对', async () => {
  const page = surface(false)
  await page.fire('install')
  await page.fire('activate')
  assert.deepEqual(page.links, [])
  assert.deepEqual(page.removed, [])
})

test('版本升级保留活动页面依赖的上一版代码，清理原缓存，不保留旧首页、附件、查询和旧数据', async () => {
  const previous = 'mewpa:' + phoneApp + ':old'
  const bundle = phoneApp + 'assets/Toolkit-91xy00xB.js'
  const records = new Map<string, Map<string, string>>([
    [
      previous,
      new Map([
        [bundle, 'old-toolkit'],
        [phoneApp + 'index.html', 'old'],
        [phoneApp + 'words.bin', 'old-table'],
        [phoneApp + 'assets/notes.pdf', 'private'],
        [bundle + '?arg=private', 'with-query'],
      ]),
    ],
  ])
  const exposed: Record<string, (event: any) => void> = {}
  const caches = {
    keys: async () => [...records.keys()],
    delete: async (key: string) => records.delete(key),
    open: async (key: string) => {
      if (!records.has(key)) records.set(key, new Map())
      const entries = records.get(key)!
      const url = (r: Request | string) => (typeof r === 'string' ? r : r.url)
      return {
        keys: async () => Array.from(entries.keys()).map((u) => new Request(u)),
        match: async (r: Request | string) => entries.get(url(r)),
        put: async (r: Request | string, v: string) => entries.set(url(r), v),
        addAll: async (reqs: Request[]) => reqs.forEach((r) => entries.set(r.url, 'fresh')),
      }
    },
  }
  const self = {
    registration: { scope: phoneApp },
    clients: { matchAll: async () => [{ url: phoneApp + '#chat' }], claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (n: string, fn: (ev: unknown) => void) => {
      exposed[n] = fn
    },
  }
  runInNewContext(readFileSync(new URL('../scripts/worker.js', import.meta.url), 'utf8'), {
    self,
    URL,
    Request,
    FILES: ['index.html', 'assets/Toolkit-99zz77AA.js'],
    VERSION: 'current',
    caches,
    fetch: async () => 'not-found',
  })
  let task: Promise<unknown> | undefined
  const schedule = (p: Promise<unknown>) => {
    task = p
  }
  exposed.install({ waitUntil: schedule })
  await task
  exposed.activate({ waitUntil: schedule })
  await task
  async function request(path: string, method = 'GET') {
    task = undefined
    exposed.fetch({ request: { method, url: path, mode: 'cors' }, respondWith: schedule })
    return task
  }
  assert.equal(await request(bundle), 'old-toolkit')
  assert.equal(await request(phoneApp + 'index.html'), 'fresh')
  assert.equal(await request(phoneApp + 'assets/notes.pdf'), undefined)
  assert.equal(await request(bundle + '?arg=private'), undefined)
  assert.equal(await request(bundle, 'POST'), undefined)
  assert.equal(records.has(previous), false)
  const contents = [...records.values()].flatMap((r) => [...r.values()])
  assert.deepEqual(contents.sort(), ['fresh', 'fresh', 'old-toolkit'])
})
