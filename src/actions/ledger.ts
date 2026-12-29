import { categoryOf, initialDraft, isLedgerAction, monthOf, sourceOf } from '../ledger/engine'
import {
  CATEGORIES,
  clean,
  id,
  localStamp,
  nowLocal,
  planBatch,
  toFen,
  validateEntry,
  type Entry,
  type LedgerState,
} from '../ledger/ledger'
import { actionDate } from './device'

export interface LedgerPlan {
  kind: 'ledger'
  op: 'add' | 'update' | 'remove' | 'list' | 'help'
  expected: number
  rows: Entry[]
  patch?: Partial<Pick<Entry, 'amountFen' | 'category' | 'note' | 'merchant'>>
  hint?: string
  more?: number
}
export const actions = {
  add: '记一笔',
  update: '修改账目',
  remove: '删除账目',
  list: '查看明细',
  help: '月簿',
}
const remove = /删除|删掉|撤销|移除|去掉|删去|删了/
const modify = /修改|更正|调整|改成|改为|改到|改一下/
const list = /明细|消费记录|交易记录|最近(?:一|几|十|[0-9]+)笔/
const item =
  /账|支出|消费|交易|明细|退款|月簿|那笔|这笔|一笔|上笔|刚才|昨天|今天|上月|本月|元|块|金额|商户|类别|分类/
const amountPat = /[￥¥]?\s*(\d+(?:\.\d+)?)\s*(?:元|块钱|块)/

const cnDigits = '零一二三四五六七八九'
function currencyNumbers(q: string) {
  // 仅在明确出现元、块、角等货币单位时转换中文数字，避免把日期和商户名当成金额。
  return q.replace(
    /([零〇一二三四五六七八九两十百千万]{1,14}|\d+(?:\.\d+)?)(元|块钱|块)(?:([零一二三四五六七八九两0-9])(?:(?:角|毛)(?:([零一二三四五六七八九0-9])分)?|(?=[\s，。！,]|$)))?/g,
    (raw: string, whole: string, _unit: string, jiao?: string, fen?: string) => {
      if (whole.includes('.') || (/^\d+$/.test(whole) && !jiao)) return raw
      const digit = (c: string) =>
        /\d/.test(c) ? Number(c) : cnDigits.indexOf(c.replace(/[〇]/, '零').replace('两', '二'))
      let high = 0,
        part = 0,
        last: number | undefined,
        previous = 10000
      if (/^\d+$/.test(whole)) high = Number(whole)
      else {
        for (const c of whole) {
          const n = digit(c)
          if (n >= 0) {
            if (last !== undefined && last !== 0) return raw
            last = n
            continue
          }
          if (c === '万') {
            high = (part + (last ?? 0)) * 10000
            part = 0
            last = undefined
            previous = 10000
            continue
          }
          const unit = c === '千' ? 1000 : c === '百' ? 100 : 10
          if (unit >= previous || (last === undefined && unit !== 10)) return raw
          part += (last ?? 1) * unit
          last = undefined
          previous = unit
        }
      }
      return (
        String(high + part + (last ?? 0)) +
        (jiao ? '.' + digit(jiao) + (fen ? digit(fen) : 0) : '') +
        '元'
      )
    },
  )
}

export function ledgerIntent(q: string) {
  if (/预算|报价|文案|稿件|合同|插件|开发|写代码/.test(q) && !/月簿|账目|账单|那笔|记一笔/.test(q))
    return false
  const edit = remove.test(q) || modify.test(q)
  if (
    /(?:记忆|习惯|对话|偏好|日历|日程|提醒|短信|邮件|开发|编程)/.test(q) &&
    !/(?:账目|账单|月簿)/.test(q)
  )
    return false
  return (
    isLedgerAction(q) ||
    (/(?:微信|支付宝|现金|今日|今天|昨天|花了|支付了|付款|买了|记一下)/.test(q) &&
      amountPat.test(currencyNumbers(q)) &&
      !/[?？]|费用多少|花了多少|比较|新闻|是否|要不要|怎么样/.test(q)) ||
    (/^(?:帮我|麻烦|请|给我|我想|把|将|删除|删掉|更正|撤销|修改|移除|去掉|清空)/.test(q) &&
      (edit || /清空/.test(q)) &&
      (item.test(q) || !!categoryOf(q) || !!sourceOf(q))) ||
    (list.test(q) && item.test(q) && !/文章|新闻|教程|怎么导出/.test(q)) ||
    /^(?:今天|昨天|刚才|前天)?(?:花了|支付了|付了|消费了|支出|记下|收到退款).{0,30}\d+(?:\.\d+)?\s*(?:元|块)/.test(
      q,
    )
  )
}
// 写入意图只产生待核对的本机草稿。明细查询走独立的只读授权流程。
export function ledgerMutation(q: string) {
  return ledgerIntent(q) && (remove.test(q) || modify.test(q) || !list.test(q))
}
function requestedDay(q: string, date: Date) {
  if (q.includes('前天'))
    return nowLocal(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 2)).slice(0, 10)
  const clean = q.replace(/\d+\.\d{1,2}\s*(?:元|块)/g, '')
  return actionDate(clean, date)
}
function newEntry(q: string, now: Date, day: string): Entry {
  const draft = initialDraft(
    q.replace(
      /今天我用|给我|帮我|记一下|我用|用支付宝|微信支付了|支付了|通过|买了|中午|上午|晚上|下午|早上|花了|花费|前天/g,
      ' ',
    ),
    now,
  )
  const date = day || draft.day
  const label = draft.merchant
    .replace(
      /^(?:一笔|刚才|前天|今天|昨天|记个账|记账|花费|消费了?|支出|买了|付款|支付|用|现金|转账|给|我)\s*/g,
      '',
    )
    .replace(
      /(?:\d{1,2}月\d{1,2}[日号]|\d{1,2}:\d{2}|前天|刚才|花费|消费了|退款到账|收到退款|退款|转账|现金|信用卡|储蓄卡)/g,
      '',
    )
    .trim()
    .replace(/^(?:的|我|了|用)+/, '')
    .trim()
  const time = q.match(/(?:^|\s)(\d{1,2}:\d{2})/)?.[1] || nowLocal(now).slice(11)
  const amount = draft.amount ? toFen(draft.amount) : 0
  return {
    id: id(),
    occurredAt: localStamp(date + ' ' + time),
    merchant: label,
    source: sourceOf(q) || draft.source,
    kind: draft.kind as Entry['kind'],
    origin: 'manual',
    category: draft.category || '其他',
    amountFen: amount,
    description: '',
    note: '',
    pending: '',
    keys: [],
  }
}

export function planLedger(
  text: string,
  date: Date,
  state: LedgerState,
  lastId?: string,
): LedgerPlan | undefined {
  const q = currencyNumbers(text.trim())
  if (!ledgerIntent(q)) return
  const base = { kind: 'ledger' as const, expected: state.version }
  const help = (hint: string): LedgerPlan => ({ ...base, op: 'help', rows: [], hint })
  if (
    q.length > 240 ||
    /别删|不要|不想|别改|不用|如果|批量|全部|所有|清空|全删|都删|删光|一键|取消/.test(q)
  )
    return help('未改动账本。请单独指定一笔账目，批量整理可在月簿中操作。')
  const op = remove.test(q) ? 'remove' : modify.test(q) ? 'update' : list.test(q) ? 'list' : 'add'
  if (/导入|恢复|导出|备份|合并|手动核对|撤回付款/.test(q))
    return help('请在月簿中完成导入、导出或核对。')
  const parts =
    op === 'update' ? q.match(/^(.*?)(?:改成|改为|改到|更正为|调整为|修改为|变成|设为)\s*(.+)$/) : null
  const target = parts?.[1] ?? q
  let day = '',
    month = ''
  try {
    day = requestedDay(target, date)
    if (!day && /(?:这个|本|上上?个?|下个?|\d{1,2})月/.test(target)) month = monthOf(target, date)
  } catch {
    return help('日期无效，请确认时间后重试。')
  }
  if (op === 'add') {
    if (month && !day) return help('请指定这笔消费发生的具体日期。')
    if (/(?:退款|消费|转账|支付|花|付|支出|记).{0,12}[-−]\d/.test(q) && !/\d{4}-\d{1,2}-/.test(q))
      return help('请填写正数金额，并明确是支出还是退款。')
    try {
      const entry = newEntry(q, date, day)
      return {
        ...base,
        op,
        rows: [entry],
        hint: sourceOf(q) ? undefined : '默认微信支付',
      }
    } catch {
      return help('金额或日期无法确认，请在月簿填写。')
    }
  }
  let patch: LedgerPlan['patch']
  if (op === 'update') {
    if (!parts) return help('请说明要修改什么，例如“把昨天的咖啡改成 16 元”。')
    const value = parts[2].replace(/[。！!]$/, '').trim()
    if (/^(?:金额)?\s*[￥¥]?\d+(?:\.\d+)?\s*(?:元|块钱|块)?$/.test(value)) {
      try {
        patch = { amountFen: toFen(value.replace(/^金额|[\s元]|块钱|块/g, '')) }
      } catch {
        return help('新金额无效。')
      }
    } else if (/备注/.test(target)) patch = { note: clean(value, 240) }
    else if (/商户|商家|名称/.test(target)) patch = { merchant: clean(value) }
    else if (CATEGORIES.includes(value)) patch = { category: value }
    else return help('可在聊天里改金额、分类、商户或备注，其他字段请在月簿里编辑。')
  }
  let amount = 0
  const old = target.match(amountPat)
  if (old) {
    try {
      amount = toFen(old[1])
    } catch {
      return help('原金额不正确，请重新指定。')
    }
  }
  const ch = sourceOf(target)
  const scope = target
    .replace(old?.[0] || '\0', '')
    .replace(/(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}[日号]?|\d{1,2}月/g, '')
    .replace(
      /帮我|看下|去掉|删去|删了|月簿[里中]|账本[里中]|收支|麻烦|可以|请|把|将|删除|删掉|撤销|移除|修改|更正|查看|最近|最新|刚才|上一笔|那一?笔|这一?笔|一笔|上笔|最?后(一笔)?|明细|账单|月簿|账本|消费|记录|开销|账目|流水|退款|支出|交易|当前|上上?个?月|下个?月|本月|这个月|今天|昨日|昨天|今日|前天|现金|支付宝|微信支付|微信|银行卡|信用卡|储蓄卡|商户|商家|名称|金额|类别|分类|备注|查询|列出|给我|查一下|查查|看看|改一下|改掉|支付|付款|那笔|这笔|[几十\d]+笔|[的，,。？！、：:\s]/g,
      '',
    )
  const matchCategory = CATEGORIES.includes(scope) ? scope : ''
  const rows = state.rows.filter(
    (r) =>
      (!lastId || !/刚才|刚记/.test(target) || r.id === lastId) &&
      (!day || r.occurredAt.startsWith(day)) &&
      (!month || r.occurredAt.startsWith(month)) &&
      (!ch || r.source === ch) &&
      (!amount || r.amountFen === amount) &&
      (!/退款/.test(target) || r.kind === 'refund') &&
      (!/消费|支出/.test(target) || r.kind === 'expense') &&
      (!scope ||
        (matchCategory
          ? r.category === scope
          : [r.merchant, r.description, r.note].some((x) =>
              x.replace(/\s/g, '').toLowerCase().includes(scope.toLowerCase()),
            ))),
  )
  const recent = /刚才|上一笔|最近一笔|最新一笔|最后一笔/.test(target)
  const max = recent && rows[0]?.occurredAt !== rows[1]?.occurredAt ? 1 : 10
  return {
    ...base,
    op,
    patch,
    rows: rows.slice(0, max),
    more: recent ? 0 : Math.max(0, rows.length - max),
  }
}

export type Editable = Pick<
  Entry,
  'amountFen' | 'merchant' | 'source' | 'category' | 'kind' | 'note' | 'occurredAt'
>
export function writeLedger(plan: LedgerPlan, index?: number, edited?: Editable, current?: LedgerState) {
  if (plan.op === 'list' || plan.op === 'help') throw Error('该操作不能写入')
  if (current && current.version !== plan.expected) throw Error('月簿有更新，请重新发起操作。')
  if (index === undefined && plan.rows.length !== 1) throw Error('请先指定一条记录。')
  const row = plan.rows[index ?? 0]
  if (!row || row.pending) throw Error('请先在月簿核对这条记录。')
  const expected = plan.expected
  if (plan.op === 'remove') return { expected, remove: [row.id] }
  const changes = edited
    ? {
        merchant: edited.merchant,
        amountFen: edited.amountFen,
        category: edited.category,
        source: row.origin === 'manual' ? edited.source : row.source,
        kind: edited.kind,
        occurredAt: edited.occurredAt,
        note: edited.note,
      }
    : plan.patch
  if (plan.op === 'update' && !changes) throw Error('未指定需要修改的字段。')
  const draft = validateEntry({ ...row, ...changes })
  const next = plan.op === 'add' && current ? planBatch(current.rows, [draft]).add[0] : draft
  if (!next) throw Error('此记录已存在。')
  return { expected, put: [next] }
}
