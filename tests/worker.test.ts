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
    open: async () => ({ addAll: async () => {} }),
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
