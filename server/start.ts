import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { protectedWriter, retryDelay } from './connection'
import { issueInvite, persistentGrant } from './access'
import { publishAddress } from './address'
import { offlineVoice } from './voice/recognize'
import { buildPhone } from './phone'
import { pairingCard, parsePublicOrigin, readSettings, tunnelEnv } from './trial'

async function main() {
  const settings = readSettings(process.env)
  delete process.env.MEWPA_API_KEY
  const cli = fileURLToPath(
    new URL('./tunnel/node_modules/tunnelmole/dist/bin/tunnelmole.js', import.meta.url),
  )
  if (!existsSync(cli)) throw Error('请先运行 npm run trial:prepare')
  const base = resolve(
    process.env.MEWPA_TRIAL_ROOT || join(process.env.LOCALAPPDATA || homedir(), 'mewPA', 'PhoneTrial'),
  )
  await mkdir(base, { recursive: true, mode: 0o700 })
  const permanent = process.env.MEWPA_PERSIST === '1' && settings.expiresAt === null
  const folder = join(base, permanent ? 'trusted' : 'connect-' + Date.now())
  await mkdir(folder, { recursive: permanent, mode: 0o700 })
  const work = join(folder, 'client')
  await mkdir(work, { recursive: permanent, mode: 0o700 })
  const grant = permanent ? persistentGrant(folder) : { invite: issueInvite(), addressId: undefined }
  const { invite } = grant
  const directory = process.env.MEWPA_PUBLISH_ADDRESS === '1' ? grant.addressId : undefined
  const transcribe = offlineVoice()
  const app = buildPhone({
    ...settings,
    ...grant,
    addressId: directory,
    vision: true,
    transcribe,
    fileTools: true,
  })
  console.log('图片已启用 · 本机语音转写' + (transcribe ? '已启用' : '未安装'))
  const location = await app.listen({ port: 0, host: '127.0.0.1' })
  const port = Number(new URL(location).port)
  const save = protectedWriter(folder)
  let running = true,
    child: ChildProcess | undefined,
    failures = 0
  let retry: NodeJS.Timeout | undefined
  let jobs = Promise.resolve()
  let pushed = false
  let pending = Promise.resolve()
  function announce(address: string, owner: ChildProcess) {
    if (!directory) return
    const valid = () => running && child === owner
    const id = directory
    const publish = async () => {
      if (!valid()) return
      try {
        await publishAddress(invite, id, address + '/v1', valid)
      } catch {
        if (valid())
          setTimeout(() => {
            if (valid()) announce(address, owner)
          }, 60000).unref()
        return
      }
      if (valid()) {
        pushed = true
        await note('ready')
      }
    }
    pending = pending.then(publish, publish)
  }
  const note = (state: string) =>
    save(
      'status.json',
      JSON.stringify({
        state,
        pushed,
        pid: process.pid,
        expiresAt: settings.expiresAt,
        port,
        forwarder: child?.pid,
      }),
    )
  const clock = setInterval(() => {
    if (
      (settings.expiresAt !== null && Date.now() >= settings.expiresAt) ||
      existsSync(join(folder, 'STOP'))
    )
      void end('stopped')
  }, 1000)
  async function end(state: string) {
    if (!running) return
    running = false
    clearInterval(clock)
    clearTimeout(retry)
    child?.kill()
    app.server.closeAllConnections()
    await Promise.allSettled([app.close(), jobs])
    await note(state).catch(() => {})
    await save(
      'pairing.html',
      '<!doctype html><meta charset="utf-8"><h1>本次 mewPA 试用已结束</h1>',
    ).catch(() => {})
    process.exitCode = state === 'failed' ? 1 : 0
  }
  process.once('SIGINT', () => void end('stopped'))
  process.once('SIGTERM', () => void end('stopped'))
  process.once('exit', () => child?.kill())
  console.log('试用目录', folder)
  if (process.platform === 'win32')
    await save('stop-trial.cmd', '@echo off\r\n> "%~dp0STOP" echo stop\r\n')
  await note('connecting')
  function connect() {
    if (!running || (settings.expiresAt !== null && Date.now() >= settings.expiresAt)) return
    const current = spawn(process.execPath, ['--dns-result-order=ipv4first', cli, String(port)], {
      cwd: work,
      env: tunnelEnv(process.env, work),
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    child = current
    const startup = setTimeout(() => current.kill(), 45000)
    const lines = createInterface({ input: current.stdout, crlfDelay: Infinity })
    let published = false
    lines.on('line', (line) => {
      if (!running || current !== child || published) return
      const address = parsePublicOrigin(line, port)
      if (!address) return
      published = true
      clearTimeout(startup)
      jobs = jobs
        .then(async () => {
          const card = await pairingCard(address, { ...settings, invite })
          if (!running || current !== child) return
          await save('pairing.html', card.html)
          await save('pairing.png', card.png)
          pushed = false
          await note('ready')
          announce(address, current)
          if (!failures)
            console.log('请在电脑上打开试用目录中的 pairing.html。请勿分享，按 Ctrl+C 可立即停止。')
        })
        .catch(() => {
          void end('failed')
        })
    })
    current.once('error', () => console.warn('隧道暂时不可用，将在本次试用期内继续重试。'))
    current.once('close', () => {
      clearTimeout(startup)
      lines.close()
      if (!running || current !== child) return
      child = undefined
      void note('connecting').catch(() => {})
      failures = published ? 1 : failures + 1
      const delay = retryDelay(failures, settings.expiresAt)
      if (!delay) {
        void end('stopped')
        return
      }
      // 网络长时间中断时也只重启隧道，不丢弃已配对的设备。
      retry = setTimeout(connect, delay)
    })
  }
  connect()
}
main().catch(() => {
  console.error('无法启动试用。请检查隧道依赖、模型和本机环境变量。')
  process.exitCode = 1
})
