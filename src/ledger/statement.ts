import { header, interpret, type SheetRow } from './bills'
import { categorize, clean, localStamp, toFen, SOURCES, type Entry } from './ledger'
import { monthOf } from './engine'

export type ReadRow = Pick<
  Entry,
  'merchant' | 'occurredAt' | 'amountFen' | 'pending' | 'kind' | 'source' | 'category'
> & {
  reportedExpense?: boolean
  movement?: 'self' | 'possible' | 'uncertain'
}
export interface Statement {
  source: 'wechat' | 'alipay'
  rows: ReadRow[]
  invalid: number
}
export class StatementError extends Error {}

export function wantsTransfers(q: string) {
  return /(?:转给|转账给|转到|汇给|打给|划给|付给).{0,6}(?:自己|本人)|(?:自己|本人|名下|同名).{0,12}(?:转给自己|转给本人|互转|划转|转账|给自己转)|自己.{0,7}转.{0,6}自己|给(?:我?自己|本人)转(?:钱|的|款|账)|自转账|self[- ]transfer/i.test(
    q,
  )
}

function isSelfLabel(label: string) {
  return /^(?:自己|我自己|本人|本人账户|本人账号|本人银行卡|转给自己|转给本人|自己的账户|自己转给自己)$/.test(
    label.trim(),
  )
}
const moveType =
  /零钱提现|零钱充值|余额提现|余额充值|充值到余额|提现到银行卡|零钱通转[入出]|转[入出]余额宝|转[入出]零钱通/
const failed =
  /失败|关闭|撤销|已取消|未支付|未付款|待付款|等待付款|作废|已退还|已过期|对方已拒收|已退回|处理中|未完成/
const success = /成功|已收钱|已收款|已转账|已存入|已到账|已完成|已支付|已领取|已签收/

function movement(type: string, merchant: string, status: string, direction: string) {
  if (failed.test(status) || /退款|退费|退货|红包|收款码/.test(type) || /收入|收款|转入/.test(direction))
    return
  if (moveType.test(type) && success.test(status)) return 'possible'
  if (!/转账|转给|资金划转/.test(type) || !/支出|付款|转出/.test(direction)) return
  if (success.test(status) && (isSelfLabel(merchant) || /转给自己|转给本人|本人账户互转/.test(type)))
    return 'self'
  return 'uncertain'
}

// 用完整的可见行统计，不用发给模型的文件节选。原始交易号仅用于当前解析的去重。
export function parseStatement(data: SheetRow[]): Statement | undefined {
  const start = data.slice(0, 120).findIndex((row) => header(row.cells))
  if (start === -1) return
  const { source, map } = header(data[start].cells)!
  const rows: ReadRow[] = []
  const seen = new Set<string>()
  let invalid = 0
  for (const { cells } of data.slice(start + 1)) {
    const take = (field: keyof typeof map) => clean(cells[map[field]], 240)
    const time = take('time')
    if (!cells.some(Boolean) || /^[=-]{3,}/.test(time)) continue
    if (time === '交易时间' || time === '交易创建时间') {
      const another = header(cells)
      if (!another || another.source !== source || JSON.stringify(another.map) !== JSON.stringify(map))
        throw new StatementError('请分开选择账单')
      continue
    }
    const type = take('type'),
      merchant = take('merchant'),
      description = take('description')
    const status = take('status'),
      direction = take('direction')
    const state = interpret(type, direction, status, description)
    const move = movement(type, merchant, status, direction)
    if (!state && !move) continue
    let amountFen, occurredAt
    try {
      amountFen = toFen(take('amount'))
      occurredAt = localStamp(time)
    } catch {
      invalid++
      continue
    }
    const trade = take('trade').replace(/^['’]/, '')
    if (trade && !/^(?:\/|-|--|无|\d+(?:\.\d+)?e[+-]?\d+)$/i.test(trade)) {
      const key = [trade, state?.kind ?? 'move', occurredAt, amountFen].join('|')
      if (seen.has(key)) continue
      seen.add(key)
    }
    rows.push({
      occurredAt,
      amountFen,
      source,
      merchant,
      category: categorize(type, merchant, description),
      kind: move ? 'transfer' : state!.kind,
      pending: move ? 'transfer' : state!.pending,
      movement: move,
      reportedExpense: /^(?:支出|付款|转出)$/.test(direction),
    })
  }
  return { source, rows, invalid }
}
const money = (n: number) => '¥' + (n / 100).toFixed(2)
export function monthInQuestion(q: string, rows: ReadRow[], date: Date, file: boolean) {
  const requested = q.match(/(?:(\d{4})\s*(?:年|[-/])\s*)?(1[012]|0?[1-9])\s*月(?:份)?/)
  if (requested) {
    const mm = requested[2].padStart(2, '0')
    if (requested[1]) return requested[1] + '-' + mm
    const years = new Set(
      rows.filter((r) => r.occurredAt.slice(5, 7) === mm).map((r) => r.occurredAt.slice(0, 4)),
    )
    if (file && years.size > 1) throw new StatementError('有多个同名月份，请指定年份')
    if (file && years.size === 1) return [...years][0] + '-' + mm
  }
  if (file && !/(?:本|这|上上?|下)个?月|\d+\s*月|\d{4}[-/]\d{1,2}/.test(q)) return ''
  try {
    return monthOf(q, date)
  } catch {
    throw new StatementError('请核对月份')
  }
}
export function movementSnapshot(rows: ReadRow[], month: string, statement?: Statement, details = true) {
  const selected = rows.filter((r) => !month || r.occurredAt.startsWith(month + '-'))
  const source = statement ? SOURCES[statement.source] + '账单文件' : '月簿'
  if (!selected.length)
    throw new StatementError(
      (month || source) + ' 没有明细' + (statement ? '，请核对账单范围' : '，可选择原账单'),
    )
  const parts: Record<'self' | 'possible' | 'uncertain', ReadRow[]> = {
    self: [],
    possible: [],
    uncertain: [],
  }
  let gross = 0,
    refunds = 0,
    income = 0,
    reported = 0,
    other = 0
  let from = selected[0].occurredAt,
    to = from
  for (const row of selected) {
    from = row.occurredAt < from ? row.occurredAt : from
    to = row.occurredAt > to ? row.occurredAt : to
    if (row.reportedExpense) reported += row.amountFen
    if (row.pending === 'duplicate') continue
    const bucket =
      row.movement ??
      (!statement && (row.kind === 'transfer' || row.pending === 'transfer')
        ? isSelfLabel(row.merchant)
          ? 'self'
          : 'uncertain'
        : undefined)
    if (bucket) {
      parts[bucket].push(row)
      continue
    }
    if (row.pending) {
      other++
      continue
    }
    if (row.kind === 'expense') gross += row.amountFen
    if (row.kind === 'refund') refunds += row.amountFen
    if (row.kind === 'income') income += row.amountFen
  }
  const lines = [
    source + ' · ' + (month || '全部可见记录'),
    '记录日期 ' + from.slice(0, 10) + ' 至 ' + to.slice(0, 10),
  ]
  if (statement) lines.push('支出列合计 ' + money(reported))
  lines.push(
    '确认消费 ' + money(gross) + ' · 退款 ' + money(refunds),
    '消费净额 ' + money(gross - refunds),
  )
  if (!details) lines.push('收入 ' + money(income))
  const names = { self: '标注本人', possible: '疑似资金划转', uncertain: '归属待核对' }
  for (const key of ['self', 'possible', 'uncertain'] as const) {
    const items = parts[key]
    if (!items.length) continue
    const sum = items.reduce((n, r) => n + r.amountFen, 0)
    lines.push(names[key] + ' · ' + items.length + ' 笔 · ' + money(sum))
    if (details) {
      for (const r of items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 10)) {
        lines.push(
          r.occurredAt.slice(0, 16) +
            ' · ' +
            SOURCES[r.source] +
            ' · ' +
            money(r.amountFen) +
            (r.reportedExpense === false ? ' · 非支出列' : ''),
        )
      }
      if (items.length > 10) lines.push('仅列最近 10 笔')
    }
  }
  if (details && !parts.self.length) lines.push('无明确本人标记')
  if (other) lines.push('其他待核对 ' + other + ' 笔')
  if (statement?.invalid) lines.push('原文件无法解析 ' + statement.invalid + ' 行')
  return lines.join('\n')
}
