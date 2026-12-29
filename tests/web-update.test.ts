import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateKeyPairSync, verify } from 'node:crypto'
import { descriptor, signedUpdate, supportedPath } from '../scripts/webRelease'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'

test('更新包只能包含白名单资源，签名覆盖版本、内容摘要和文件长度', () => {
  const files = new Map([
    ['index.html', Buffer.from('<h1>mewPA</h1>')],
    ['assets/index-abcd1234.js', Buffer.from('ready()')],
  ])
  const body = descriptor('1.8.1', 1, 'abcdef012345678901', files)
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pub = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const signed = signedUpdate(body, keys.privateKey, pub)
  const signature = Buffer.from(signed.split('\n')[0], 'base64')
  assert.equal(signed.slice(signed.indexOf('\n') + 1), body)
  assert.ok(verify('RSA-SHA256', Buffer.from(body), keys.publicKey, signature))
  assert.ok(
    !verify('RSA-SHA256', Buffer.from(body.replace('1.8.1', '1.8.2')), keys.publicKey, signature),
  )
  assert.throws(() => signedUpdate(body, keys.privateKey, 'other key'))
  for (const path of [
    '../index.html',
    'assets/../index.html',
    'assets/1.js?x',
    'data.txt',
    'pairing.html',
    '.env',
    'classes.dex',
    'assets/a.dex',
    'https://site/1.js',
    'sw.js',
  ]) {
    assert.equal(supportedPath(path), false, path)
    assert.throws(() =>
      descriptor('1.8.1', 1, 'abcdef012345678901', new Map([...files, [path, Buffer.from('x')]])),
    )
  }
  assert.throws(() => descriptor('bad version', 1, 'abcdef012345678901', files))
})
test('网页检查时只返回当前构建标识，资源下载失败不替换页面或缓存', async () => {
  const handlers: Record<string, (e: any) => void> = {}
  const messages: unknown[] = []
  let installed = false
  const client = {
    url: 'https://mobile.example/app/#chat',
    postMessage: (value: unknown) => messages.push(value),
  }
  const root = 'https://mobile.example/app/'
  const self = {
    registration: { scope: root },
    clients: { matchAll: async () => [client], claim: async () => {} },
    skipWaiting: async () => {
      installed = true
    },
    addEventListener: (event: string, fn: (e: any) => void) => {
      handlers[event] = fn
    },
  }
  const caches = {
    open: async () => ({
      addAll: async (reqs: Request[]) => {
        assert.ok(reqs[0].integrity.startsWith('sha256-'))
        throw Error('下载中断')
      },
    }),
    keys: async () => [],
    delete: async () => false,
  }
  runInNewContext(readFileSync('scripts/worker.js', 'utf8'), {
    self,
    caches,
    URL,
    Request,
    FILES: ['index.html'],
    VERSION: 'a'.repeat(18),
    INTEGRITY: { 'index.html': 'sha256-yVdR0GQZ7SGBTyKpzeKxt8pU+BLcUqVWkO33BR+rUAs=' },
    RELEASE: '1.8.1',
  })
  let task: Promise<unknown> | undefined
  handlers.install({ waitUntil: (p: Promise<unknown>) => (task = p) })
  await assert.rejects(task!, /下载中断/)
  assert.equal(installed, false)
  assert.deepEqual(messages, [])
  handlers.message({ data: { type: 'mew-version' }, source: client })
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [
    { type: 'mew-version', build: 'a'.repeat(18), version: '1.8.1' },
  ])
})
