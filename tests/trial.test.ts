import test from 'node:test'
import assert from 'node:assert/strict'
import { issueInvite } from '../server/access'
import { readSettings, tunnelEnv, parsePublicOrigin, pairingCard } from '../server/trial'
import { parsePair } from '../src/core/relay'

const settings = {
  MEWPA_API_KEY: 'only-the-service-may-see-this',
  MEWPA_MODEL: 'test-1',
  MEWPA_API_BASE: 'https://models.example/v1',
  HOME: 'private-profile',
  OTHER_KEY: 'unrelated',
}
test('隧道子进程使用隔离环境，不继承模型和系统凭据，默认不设截止时间', () => {
  const opts = readSettings(settings, 100)
  assert.equal(opts.expiresAt, null)
  assert.equal(readSettings({ ...settings, MEWPA_TRIAL_UNTIL: '65000' }, 100).expiresAt, 65000)
  assert.throws(() => readSettings({ ...settings, MEWPA_TRIAL_UNTIL: '99' }, 100))
  assert.ok(!('chats' in opts || 'searches' in opts))
  assert.equal(opts.model, 'test-1')
  assert.equal(opts.upstream, 'https://models.example/v1')
  assert.ok(!opts.origins.some((s) => s === '*'))
  const e = tunnelEnv(settings, 'private-work')
  assert.equal(e.HOME, 'private-work')
  assert.equal(e.TUNNELMOLE_TELEMETRY, '0')
  assert.doesNotMatch(JSON.stringify(e), /private-profile|unrelated|only-the-service|MEWPA/)
  assert.throws(() => readSettings({ ...settings, MEWPA_API_KEY: '' }, 100))
  assert.throws(() => readSettings({ ...settings, MEWPA_API_BASE: 'http://test.site' }, 100))
  assert.throws(() => readSettings({ ...settings, MEWPA_MODEL: 'x<script>' }, 100))
})
test('仅识别隧道客户端绑定本机已选端口的 HTTPS 输出', () => {
  const address = 'https://sample-1.tunnelmole.net'
  const msg = address + ' ⟶   http://localhost:37144'
  assert.equal(parsePublicOrigin(msg, 37144), address)
  assert.equal(parsePublicOrigin(msg, 3714), undefined)
  assert.equal(parsePublicOrigin('POST /' + msg, 37144), undefined)
  assert.equal(parsePublicOrigin(msg.replace('.net', '.net.evil.com'), 37144), undefined)
  assert.equal(parsePublicOrigin(msg.replace('https:', 'http:'), 37144), undefined)
})
test('本机配对卡提供能识别的链接和图片，不含模型密钥或外部代码', async () => {
  const opts = readSettings(settings, Date.now())
  const invite = issueInvite()
  const card = await pairingCard('https://demo-1.tunnelmole.net', { ...opts, invite })
  assert.equal(parsePair(card.link)?.invite, invite)
  assert.equal(card.png.subarray(1, 4).toString(), 'PNG')
  assert.match(card.html, /data:image\/png;base64,/)
  assert.doesNotMatch(card.html, /到期|有效期|24 小时/)
  assert.match(card.html, /手动关闭/)
  assert.match(card.html, /自动连接/)
  assert.doesNotMatch(card.html, /刷新后可再次扫码/)
  assert.doesNotMatch(card.html, /剩余|上限|额度|次搜索|次模型/)
  assert.match(card.link, /#connect=/)
  assert.doesNotMatch(card.html, /private-profile|only-the-service|models\.example|<script|<iframe/i)
})

test('隧道连续断线也会保留本次授权并在到期前重试，退出只由用户或到期触发', async () => {
  const { retryDelay } = await import('../server/connection')
  assert.equal(retryDelay(1, null, Date.now() + 400 * 86400000), 1500)
  assert.equal(retryDelay(100, null), 60000)
  for (const failure of [1, 2, 6, 7, 50, 200]) {
    const delay = retryDelay(failure, 120000, 0)
    assert.ok(delay > 0 && delay <= 60000)
  }
  assert.equal(retryDelay(20, 17500, 16000), 1500)
  assert.equal(retryDelay(20, 400, 401), 0)
})
test('快速切换状态不会让旧内容残留在状态文件，最后一次写入胜出', async () => {
  const { protectedWriter } = await import('../server/connection')
  const { mkdtemp, readFile, readdir } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'mew-connection-'))
  const save = protectedWriter(dir)
  for (let round = 0; round < 4; round++) {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        save(
          'status.json',
          JSON.stringify(
            i === 19 ? { state: 'stopped', round } : { state: 'connecting', detail: 'a'.repeat(1200) },
          ),
        ),
      ),
    )
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'status.json'), 'utf8')), {
      state: 'stopped',
      round,
    })
  }
  assert.deepEqual(await readdir(dir), ['status.json'])
  await assert.rejects(save('../escape.txt', ''))
})
