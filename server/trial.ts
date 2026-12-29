import QRCode from 'qrcode'
import { trustedEndpoint } from '../src/core/http'
import { makeLink, phoneApp } from '../src/core/relay'
import type { Grant } from './access'

type Env = Record<string, string | undefined>
export function readSettings(env: Env, now = Date.now()) {
  const model = env.MEWPA_MODEL?.trim() || ''
  const apiKey = env.MEWPA_API_KEY?.trim() || ''
  const upstream = trustedEndpoint(env.MEWPA_API_BASE || '')
  if (
    !upstream.startsWith('https://') ||
    !apiKey ||
    /\s/.test(apiKey) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(model)
  )
    throw Error('请设置有效的 MEWPA_API_BASE、MEWPA_MODEL 和 MEWPA_API_KEY')
  // 默认由用户手动结束。显式指定的旧截止时间仍按原意执行。
  const expiresAt = env.MEWPA_TRIAL_UNTIL ? Number(env.MEWPA_TRIAL_UNTIL) : null
  if (
    expiresAt !== null &&
    (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > 8640000000000000)
  )
    throw Error('试用截止时间无效')
  return {
    model,
    apiKey,
    upstream,
    origins: [new URL(phoneApp).origin, 'https://appassets.androidplatform.net'],
    expiresAt,
  }
}

// 子进程只需要自己的配置目录和系统运行路径，不继承电脑上的凭据。
export function tunnelEnv(env: Env, work: string): Env {
  return {
    SystemRoot: env.SystemRoot,
    WINDIR: env.WINDIR,
    PATH: env.PATH,
    HOME: work,
    USERPROFILE: work,
    APPDATA: work,
    LOCALAPPDATA: work,
    TMPDIR: work,
    TEMP: work,
    TMP: work,
    TUNNELMOLE_TELEMETRY: '0',
    NO_COLOR: '1',
  }
}
export function parsePublicOrigin(line: string, port: number) {
  const result = line
    .trim()
    .match(/^(https:\/\/[a-z0-9-]+\.tunnelmole\.net)\s+⟶\s+http:\/\/localhost:(\d+)$/)
  if (result && Number(result[2]) === port) return result[1]
}
export async function pairingCard(origin: string, options: Grant & { expiresAt: number | null }) {
  const link = makeLink(origin, options.invite)
  const png = await QRCode.toBuffer(link, {
    errorCorrectionLevel: 'M',
    margin: 4,
    scale: 8,
    type: 'png',
  })
  const validity =
    options.expiresAt === null
      ? '运行至手动关闭'
      : new Date(options.expiresAt).toLocaleString('zh-CN', { hour12: false }) + ' 到期'
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">' +
    '<title>mewPA · 私人配对</title><style>*{box-sizing:border-box}body{font:16px/1.6 system-ui;color:#28223e;background:#f3f1fb;display:grid;min-height:100svh;margin:0;padding:20px;place-items:center}main{max-width:438px;background:#fff;border-radius:28px;padding:26px 30px;box-shadow:0 18px 60px #392f7e11;text-align:center}em{font-weight:750;color:#6749c8;font-style:normal}h1{font-size:24px;margin:8px}p{font-size:14px;color:#645a7c;margin:4px 0}img{width:min(100%,280px);height:auto;display:block;margin:5px auto}b{font-size:13px;overflow-wrap:anywhere}section{background:#f5f3ff;border-radius:18px;margin:18px 0 12px;padding:14px}strong{color:#a13650;font-size:14px}small{font-size:12px;color:#766b8a}details{font-size:14px;color:#6343ba;margin-top:12px}summary{cursor:pointer}input{width:100%;padding:9px;border-radius:10px;border:1px solid #aaa;margin:8px 0}</style></head>' +
    '<body><main><em>mewPA</em><h1>扫码连接这台电脑</h1><p>用 mewPA 扫码</p>' +
    '<img alt="手机配对码" src="data:image/png;base64,' +
    png.toString('base64') +
    '"><b>' +
    new URL(origin).hostname +
    '</b>' +
    '<section>' +
    validity +
    ' · 记住后自动连接<p>上游可能计费</p></section>' +
    '<strong>私人配对码，请勿分享</strong>' +
    '<details><summary>手动配对</summary><input aria-label="配对链接" type="password" autocomplete="off" readonly value="' +
    link +
    '"><small>设置 → 配对电脑</small></details></main></body></html>'
  return { png, html, link }
}
