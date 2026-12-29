import type { NativeStatus, PaymentHint } from './android-bridge'
import { fingerprint, planBatch, validateEntry, type Entry } from './ledger'

export function paymentState(s?: NativeStatus) {
  if (!s) return '正在检查通知服务'
  if (!s.enabled) return '未开启 · 可手动授权'
  if (!s.authorized) return '需要系统授权'
  if (!s.connected && s.listener === 'waiting') return '已授权 · 正在等待系统连接'
  if (!s.connected && s.listener === 'timeout') return '已授权 · 监听连接超时'
  if (!s.connected && s.listener === 'failed') return '系统拒绝重连 · 查看修复方法'
  if (s.connected === false) return '已授权 · 监听服务未连接'
  if (s.hintCount) return s.hintCount + ' 条付款提示待补记'
  if (s.wechatMasked || s.alipayMasked) return (s.wechatMasked ? '微信' : '支付宝') + '通知内容已隐藏'
  if (s.pending) return s.pending + ' 笔提醒待处理'
  return s.connected ? '监听中 · 仅识别明确的支付通知' : '已开启 · 请检查通知权限'
}

export async function hintEntry(row: Entry, hint: PaymentHint, rows: Entry[]) {
  if (
    !/^[a-f0-9]{64}$/.test(hint.id) ||
    row.source !== hint.source ||
    !['wechat', 'alipay'].includes(row.source)
  )
    throw Error('提醒已变化，请重新核对。')
  const key = await fingerprint('n', [hint.source, hint.id])
  const entry = validateEntry({ ...row, origin: 'manual', keys: [key] })
  const result = planBatch(rows, [entry]).add[0]
  if (!result) throw Error('这条提醒已处理，请检查已入账记录。')
  return result
}
