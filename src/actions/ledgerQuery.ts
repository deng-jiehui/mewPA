import { z } from 'zod'
import type { ReadRow } from '../ledger/statement'
import { CATEGORIES, KINDS, SOURCES, localStamp } from '../ledger/ledger'
import { categoryOf } from '../ledger/engine'

// 模型只能申请读取这组字段，不接收模型生成的账目、写操作、代码或任意查询表达式。
const request = z.strictObject({
  action: z.literal('query'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  metric: z.enum(['net', 'expense', 'refund', 'count', 'income', 'share']),
  group: z.enum(['total', 'category', 'channel', 'day', 'month', 'items']),
  source: z.enum(['wechat', 'alipay', 'cash', 'card']).optional(),
  category: z.string().max(8).optional(),
  merchant: z.string().min(1).max(32).optional(),
})
const response = z.union([
  request,
  z.strictObject({ action: z.literal('reply'), text: z.string().trim().min(1).max(360) }),
])
export type LedgerQuery = z.infer<typeof request>
const terms = {
  net: '净支出',
  expense: '支出',
  refund: '退款',
  count: '支出笔数',
  income: '收入',
  share: '消费占比',
}
const detail =
  /明细|逐笔|逐条|列表|记录|哪(?:些|几|一)笔|一笔笔|每笔|最近.{0,4}笔|列出.{0,8}笔|transactions?|details?/i
const book =
  /月簿|月薄|账[簿本单目]|我(?:的|记的)账|记账记录|(?:消费|支出|支付|交易)(?:记录|明细)|我的流水|my (?:ledger|bills?|spending)/i

export function accessQuestion(q: string) {
  return (
    book.test(q) &&
    !/多少|几笔|合计|总额|对比|分析|统计|占比|帮我查|帮我看|查一下|看看/.test(q) &&
    /看(?:得|到|见)|能否|能不能|可以|访问|权限|授权|读(?:取|到|得)|连接|支持|查得到|查到吗|可见|can you|access/i.test(
      q,
    )
  )
}
export function declinesLedgerAccess(q: string) {
  return /(?:别|不要|不准|不许|禁止|请勿|不想|不允许|不同意|不授权|拒绝).{0,20}(?:上传|提交|发送|发给|外发|出网|读|查|访问|分享|授权|告诉模型)|仅本机|只在本地|从网上搜|do not (?:read|send|share|upload)/i.test(
    q,
  )
}

export function ledgerDesignQuestion(q: string) {
  return (
    /(?:设计|开发|实现|编写|做|写).{0,16}(?:记账|账本|月簿|账单).{0,8}(?:软件|应用|产品|界面|程序|插件|功能|系统|代码|工具|app)/i.test(
      q,
    ) && !/我的账|我的月簿|个人账|这笔|那笔|\d+\s*(?:元|块|笔)/.test(q)
  )
}

export function ledgerQuestion(q: string) {
  if (ledgerDesignQuestion(q)) return false
  if (
    !book.test(q) &&
    /人均|政府|全国|财政|行业报告|小程序开发|写(?:篇|一篇|一份)|做一款|设计一款|插件|编程|写代码|写一个|文案|展板预算|报价单/.test(
      q,
    )
  )
    return false
  return (
    book.test(q) ||
    /支出|开销|花销|消费了|花了多少|花费了多少|(?:本|这|上|下)个?月.{0,14}(?:消费|收入|退款|花费|开支|花多|花钱)|花在哪|钱花|退款多少|开支多少|消费[总共明情分多统按]|按渠道统计|收支情况|我.{0,8}(?:消费|开支|花费|收入|退款)/.test(
      q,
    ) ||
    (!!categoryOf(q) && /占比|明细|花了|多少钱/.test(q))
  )
}

export function parseLedgerReply(raw: string, question: string) {
  const clean = raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1')
  const result = response.parse(
    accessQuestion(question) && !/^[{\[`]/.test(clean)
      ? { action: 'reply', text: clean }
      : JSON.parse(clean),
  )
  if (result.action === 'reply') {
    // 没有收到证据时不接受猜测的余额和账目数字。
    if (/(?:[¥￥]\s*[\d.]+|[\d.]+\s*(?:元|块|笔|%))/.test(result.text)) throw Error('没有账目依据')
    return result
  }
  if (accessQuestion(question)) throw Error('无需查账')
  const { from, to, category, merchant, group, metric } = result
  localStamp(from)
  localStamp(to)
  if (from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000) throw Error('日期范围无效')
  if (category && !CATEGORIES.includes(category)) throw Error('无效分类')
  if (merchant && (!question.includes(merchant) || /[\r\n\t]/.test(merchant)))
    throw Error('商户必须来自本次问题')
  if (group === 'items' && (!detail.test(question) || metric === 'share' || metric === 'count'))
    throw Error('未请求明细')
  if (metric === 'share' && group !== 'category' && !category) throw Error('缺少分类')
  return result
}
const money = (n: number) => '¥' + (n / 100).toFixed(2)
function relevant(row: ReadRow, metric: LedgerQuery['metric']) {
  if (metric === 'income' || metric === 'refund') return row.kind === metric
  return row.kind === 'expense' || (metric === 'net' && row.kind === 'refund')
}

// 只构造可直接展示、可逐字核对的快照。不要把 Entry 对象交给传输层。
export function ledgerSnapshot(rows: ReadRow[], plan: LedgerQuery) {
  const { from, to, metric, group, source, category, merchant } = plan
  const scope = [from === to ? from : from + ' 至 ' + to, source && SOURCES[source], category, merchant]
    .filter(Boolean)
    .join(' · ')
  const groups = new Map<string, number>()
  const items: ReadRow[] = []
  let denominator = 0
  for (const r of rows) {
    if (r.pending || !relevant(r, metric)) continue
    const day = r.occurredAt.slice(0, 10)
    if (
      day < from ||
      day > to ||
      (source && source !== r.source) ||
      (merchant && !r.merchant.includes(merchant))
    )
      continue
    denominator += r.amountFen
    if (category && category !== r.category) continue
    if (group === 'items') {
      items.push(r)
      continue
    }
    const label =
      group === 'category'
        ? r.category
        : group === 'channel'
          ? SOURCES[r.source]
          : group === 'day'
            ? day
            : group === 'month'
              ? day.slice(0, 7)
              : ''
    const value =
      metric === 'count' ? 1 : metric === 'net' && r.kind === 'refund' ? -r.amountFen : r.amountFen
    groups.set(label, (groups.get(label) ?? 0) + value)
  }
  if (group === 'items') {
    const sorted = items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    const lines = sorted
      .slice(0, 10)
      .map((r) =>
        [
          r.occurredAt.slice(0, 10),
          r.category,
          SOURCES[r.source],
          KINDS[r.kind],
          money(r.amountFen),
        ].join(' · '),
      )
    return [
      scope,
      lines.length
        ? terms[metric] + '明细 · ' + (sorted.length > 10 ? '最近 10 笔' : lines.length + ' 笔')
        : '无匹配记录',
      ...lines,
    ].join('\n')
  }
  const values = Array.from(groups)
  if (values.length > 31) throw Error('请缩短日期范围')
  if (group === 'month' || group === 'day') values.sort(([a], [b]) => a.localeCompare(b))
  else values.sort(([, a], [, b]) => b - a)
  const lines = values.map(([name, n]) => {
    const value =
      metric === 'count'
        ? n + ' 笔'
        : metric === 'share'
          ? denominator
            ? ((n * 100) / denominator).toFixed(1) + '%'
            : '—'
          : money(n)
    return [name, terms[metric], value].filter(Boolean).join(' · ')
  })
  return [scope, ...(lines.length ? lines : ['无匹配记录'])].join('\n')
}
