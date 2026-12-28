import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { issueInvite } from './access'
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
  const folder = join(base, 'connect-' + Date.now())
  await mkdir(folder, { mode: 0o700 })
  const work = join(folder, 'client')
  await mkdir(work, { mode: 0o700 })
  const invite = issueInvite()
  const transcribe = offlineVoice()
  const app = buildPhone({ ...settings, invite, vision: true, transcribe })
  console.log('图片已启用 · 本机语音转写' + (transcribe ? '已启用' : '未安装'))
  const location = await app.listen({ port: 0, host: '127.0.0.1' })
  const port = Number(new URL(location).port)
  const save = (file: string, data: string | Buffer) =>
    writeFile(join(folder, file), data, { mode: 0o600 })
  let running = true,
    child: ChildProcess | undefined,
    failures = 0
  let retry: NodeJS.Timeout | undefined
  let jobs = Promise.resolve()
  const note = (state: string) =>
    save(
      'status.json',
      JSON.stringify({
        state,
        pid: process.pid,
        expiresAt: settings.expiresAt,
        port,
        forwarder: child?.pid,
      }),
    )
  const clock = setInterval(() => {
    if (Date.now() >= settings.expiresAt || existsSync(join(folder, 'STOP'))) void end('stopped')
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
    if (!running || Date.now() >= settings.expiresAt) return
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
          await note('ready')
          console.log('请在电脑上打开试用目录中的 pairing.html。请勿分享，按 Ctrl+C 可立即停止。')
        })
        .catch(() => {
          void end('failed')
        })
    })
    current.once('error', () => void end('failed'))
    current.once('close', () => {
      clearTimeout(startup)
      lines.close()
      if (!running || current !== child) return
      child = undefined
      void note('connecting').catch(() => {})
      if (published) failures = 0
      if (++failures > 6) {
        void end('failed')
        return
      }
      // 免费隧道重连后地址可能变更。保持同一个本机服务和原有到期时间。
      retry = setTimeout(connect, Math.min(30000, 1500 * 2 ** (failures - 1)))
    })
  }
  connect()
}
main().catch(() => {
  console.error('无法启动试用。请检查隧道依赖、模型和本机环境变量。')
  process.exitCode = 1
})
