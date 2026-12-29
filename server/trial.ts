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
  const end = now + 86400000
  const expiresAt = env.MEWPA_TRIAL_UNTIL ? Number(env.MEWPA_TRIAL_UNTIL) : end
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > end)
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
export async function pairingCard(origin: string, options: Grant & { expiresAt: number }) {
  const link = makeLink(origin, options.invite)
  const png = await QRCode.toBuffer(link, {
    errorCorrectionLevel: 'M',
    margin: 4,
    scale: 8,
    type: 'png',
  })
  const date = new Date(options.expiresAt).toLocaleString('zh-CN', { hour12: false })
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">' +
    '<title>mewPA · 私人配对</title><style>*{box-sizing:border-box}body{font:16px/1.6 system-ui;color:#28223e;background:#f3f1fb;display:grid;min-height:100svh;margin:0;padding:20px;place-items:center}main{max-width:438px;background:#fff;border-radius:28px;padding:26px 30px;box-shadow:0 18px 60px #392f7e11;text-align:center}em{font-weight:750;color:#6749c8;font-style:normal}h1{font-size:24px;margin:8px}p{font-size:14px;color:#645a7c;margin:4px 0}img{width:min(100%,280px);height:auto;display:block;margin:5px auto}b{font-size:13px;overflow-wrap:anywhere}section{background:#f5f3ff;border-radius:18px;margin:18px 0 12px;padding:14px}strong{color:#a13650;font-size:14px}small{font-size:12px;color:#766b8a}details{font-size:14px;color:#6343ba;margin-top:12px}summary{cursor:pointer}input{width:100%;padding:9px;border-radius:10px;border:1px solid #aaa;margin:8px 0}</style></head>' +
    '<body><main><em>mewPA</em><h1>扫码连接这台电脑</h1><p>用 mewPA 内的「扫码配对」核对地址并确认。</p>' +
    '<img alt="手机配对码" src="data:image/png;base64,' +
    png.toString('base64') +
    '"><b>' +
    new URL(origin).hostname +
    '</b>' +
    '<section>对话和搜索不限次数<p>上游服务可能按实际用量收费</p><p>' +
    date +
    ' 到期（电脑时间）</p></section>' +
    '<strong>限本人使用，请勿分享二维码或链接。</strong><p>记住配对后，在有效期内再次打开同一应用会自动连接。若地址变化，刷新此卡片，在手机的「管理连接」里更新主机名即可。请保持电脑联网。</p>' +
    '<details><summary>手动配对</summary><input aria-label="配对链接" type="password" autocomplete="off" readonly value="' +
    link +
    '"><small>复制上面的链接，在应用设置中选择「配对电脑」后粘贴。</small></details></main></body></html>'
  return { png, html, link }
}
