import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { waitForListener } from '../src/ledger/listener'
import { paymentState } from '../src/ledger/paymentHints'
import type { NativeStatus } from '../src/ledger/android-bridge'

const base: NativeStatus = { enabled: true, authorized: true, connected: false, pending: 0 }
const tick = async () => {}

test('重连请求本身不算成功，等待系统确认且支持后到回调', async () => {
  let n = 0
  const status = async () => ({ ...base, connected: ++n >= 4 })
  const r = await waitForListener(status, new AbortController().signal, tick)
  assert.equal(r.connected, true)
  assert.equal(n, 4)
  assert.match(paymentState({ ...base, listener: 'waiting' }), /连接中|等待系统/)
  assert.match(paymentState({ ...base, listener: 'timeout' }), /超时|未连接|未确认/)
})
test('监听超时、撤权与停用都有终点，退出页面后不再查询', async () => {
  let n = 0
  const query = async () => {
    n++
    return base
  }
  const r = await waitForListener(query, new AbortController().signal, tick)
  assert.equal(r.connected, false)
  assert.ok(n > 1 && n <= 15)
  for (const changes of [{ enabled: false }, { authorized: false }, { listener: 'failed' as const }]) {
    let calls = 0
    await waitForListener(
      async () => {
        calls++
        return { ...base, ...changes }
      },
      new AbortController().signal,
      tick,
    )
    assert.equal(calls, 1)
  }
  const ac = new AbortController()
  n = 0
  await assert.rejects(
    waitForListener(query, ac.signal, async () => {
      ac.abort()
    }),
    { name: 'AbortError' },
  )
  assert.equal(n, 1)
})
test('安卓允许截图，授权返回时恢复监听，修复不新增读取短信或录屏权限', () => {
  const read = (name: string) => readFileSync('android/app/src/main/' + name, 'utf8')
  const java = read('java/cn/mewpa/mobile/MainActivity.java')
  assert.doesNotMatch(java, /FLAG_SECURE|setRecentsScreenshotEnabled\(false\)/)
  assert.match(java, /onResume\(\)[\s\S]*PaymentListener\.ensure/)
  assert.match(java, /ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS/)
  assert.match(java, /ACTION_NOTIFICATION_LISTENER_SETTINGS/)
  assert.match(java, /ACTION_APPLICATION_DETAILS_SETTINGS/)
  const manifest = read('AndroidManifest.xml')
  assert.doesNotMatch(
    manifest,
    /READ_SMS|MEDIA_PROJECTION|REQUEST_IGNORE_BATTERY_OPTIMIZATIONS|ACCESSIBILITY_SERVICE/,
  )
  assert.match(manifest, /BIND_NOTIFICATION_LISTENER_SERVICE/)
})
