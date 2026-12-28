import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { MessageChannel } from 'node:worker_threads'
import type { LedgerState } from '../src/ledger/ledger.ts'

test('模拟原生通知端口，写入后确认、重投不重复、清空后停止采集', async () => {
  const origin = 'https://appassets.androidplatform.net'
  const sandbox = Object.assign(new EventTarget(), {
    location: { origin, pathname: '/index.html' },
  })
  Object.defineProperty(globalThis, 'window', { value: sandbox, configurable: true })
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'MewPAAndroid/1.0' },
    configurable: true,
  })
  const { LedgerEngine } = await import('../src/ledger/engine.ts')
  const { nativeLedger, tapHaptic } = await import('../src/ledger/android-bridge.ts')
  assert.equal(nativeLedger.available, true)
  const engine = new LedgerEngine()
  const bridge = new MessageChannel(),
    rejected = new MessageChannel()
  const send = (host: string, pipe: MessageChannel) =>
    sandbox.dispatchEvent(
      Object.assign(new Event('message'), {
        origin: host,
        data: 'mewpa-bridge',
        ports: [pipe.port2],
      }),
    )
  send('https://external.invalid', rejected)
  send(origin, bridge)
  let haptics = 0
  let queue = [
    {
      id: 'test-notification',
      source: 'wechat',
      kind: 'expense',
      occurredAt: '2026-11-01 12:22:32',
      amountFen: 2100,
      merchant: '本地咖啡',
    },
  ]
  let fail = true,
    disabled = false,
    cleared = false,
    updated = 0
  sandbox.addEventListener('ledger-updated', () => updated++)
  bridge.port1.on('message', async (value) => {
    const { method, id, args } = JSON.parse(value)
    let result: unknown = null
    switch (method) {
      case 'tap':
        haptics++
        assert.deepEqual(args, {})
        return
      case 'status':
        result = { enabled: true, authorized: true, pending: queue.length }
        break
      case 'list':
        result = queue
        break
      case 'ack':
        assert.deepEqual(args.ids, ['test-notification'])
        assert.equal(((await engine.handle('local', 'read', {})) as LedgerState).rows.length, 1)
        if (fail) {
          fail = false
          bridge.port1.postMessage(JSON.stringify({ id, ok: false, error: '未确认' }))
          return
        }
        queue = []
        break
      case 'setEnabled':
        disabled = args.enabled === false
        break
      case 'clear':
        cleared = true
        break
    }
    bridge.port1.postMessage(JSON.stringify({ id, ok: true, result }))
  })
  try {
    tapHaptic()
    await assert.rejects(() => engine.handle('local', 'sync', {}), /未确认/)
    assert.equal(haptics, 1)
    assert.equal(updated, 1)
    const first = (await engine.handle('local', 'read', {})) as LedgerState
    assert.equal(first.rows[0].amountFen, 2100)
    assert.ok(!JSON.stringify(first).includes('test-notification'))
    assert.deepEqual(await engine.handle('local', 'sync', {}), { added: 0 })
    assert.equal(updated, 1)
    assert.equal(queue.length, 0)
    await engine.purge('local')
    assert.ok(disabled && cleared)
  } finally {
    for (const pair of [bridge, rejected]) {
      pair.port1.close()
      pair.port2.close()
    }
  }
})
