import {
  CATEGORIES,
  LIMIT,
  SOURCES,
  clean,
  fromNotification,
  localStamp,
  nowLocal,
  planBatch,
  restore,
  summarize,
  validateEntry,
} from './ledger'
import type { Entry, LedgerState, Source } from './ledger'
import { nativeLedger } from './android-bridge'

type Message = Record<string, unknown>
const fields = [
  'id',
  'source',
  'origin',
  'occurredAt',
  'amountFen',
  'merchant',
  'description',
  'kind',
  'category',
  'note',
  'keys',
  'pending',
  'candidates',
]

function object(value: unknown, allowed: string[]): Message {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k))
  ) {
    throw new Error('月簿请求格式无效')
  }
  return value as Message
}
function checkProfile(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 180 || /[\x00-\x1f]/.test(value)) {
    throw new Error('未选择有效的本机用户')
  }
}
function checkRows(rows: Entry[]) {
  if (rows.length > LIMIT) throw new Error('单个账本不能超过十万笔')
  const ids = new Set<string>(),
    keys = new Set<string>()
  for (const r of rows) {
    if (ids.has(r.id)) throw new Error('存在重复的记录标识')
    ids.add(r.id)
    for (const key of r.keys) {
      if (keys.has(key)) throw new Error('存在重复的交易标识')
      keys.add(key)
    }
  }
}

function update(current: Entry[], message: Message): Entry[] {
  if (
    ('put' in message && !Array.isArray(message.put)) ||
    ('remove' in message && !Array.isArray(message.remove))
  )
    throw new Error('请检查账目列表')
  const put = (message.put as unknown[] | undefined) ?? []
  const remove = (message.remove as unknown[] | undefined) ?? []
  if (put.length + remove.length === 0 || put.length > LIMIT || remove.length > LIMIT)
    throw new Error('变更数量无效')
  const entries = put.map((v) => validateEntry(object(v, fields)))
  const dict = new Map(current.map((r) => [r.id, r]))
  const targets = new Set<string>()
  for (const key of remove) {
    if (typeof key !== 'string' || !dict.delete(key)) throw new Error('待删除的账目已变化')
    targets.add(key)
  }
  for (const row of entries) {
    if (targets.has(row.id)) throw new Error('同一条记录不能重复提交')
    targets.add(row.id)
    dict.set(row.id, row)
  }
  return [...dict.values()]
}

function checkVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('请刷新账本并重试')
  return value
}

const writePrompt =
  /记(?:个账|笔|账|一笔)|记下.{0,14}(?:元|块|支出|消费|花费|退款)|补记|新增.{0,8}(?:账目|开销|支出|消费)|(?:添加|录入|登记|记录|删除|修改|清空|取消|撤销|编辑|更正|导入|恢复|导出).{0,16}(?:账|支出|消费|明细|花费|退款|元|块|转账)|(?:付了|花了|转了|支付了)\s*[￥¥]?\d+(?:\.\d{1,2})?\s*(?:元|块)/
const scopePrompt =
  /(?:支出|花了多少|花费|我花|账单|月簿|开销|花销|消费了|消费[总共明记情分多统按]|退款[金多总]|花多少钱|用了多少钱|花在哪|花到哪|支出占比)/
const channels: Array<[RegExp, Source]> = [
  [/微信|零钱/, 'wechat'],
  [/支付宝|余额宝/, 'alipay'],
  [/银行卡|信用卡|储蓄卡/, 'card'],
  [/现金/, 'cash'],
]
const names: Array<[RegExp, string]> = [
  [/吃饭|早饭|早餐|午饭|午餐|晚餐|晚饭|夜宵|外卖|咖啡/, '餐饮'],
  [/公交|地铁|打车|油费/, '交通'],
  [/房租|租房/, '住房'],
  [/药费|看病/, '医疗'],
  [/红包/, '人情'],
]

export function sourceOf(text: string) {
  return channels.find(([rule]) => rule.test(text))?.[1]
}
export function categoryOf(text: string) {
  return CATEGORIES.find((n) => text.includes(n)) || names.find(([rule]) => rule.test(text))?.[1]
}
export function isLedgerAction(text: string) {
  return (
    (writePrompt.test(text) || /(?:付款|支付|转账|支出|花了)\s*[¥￥]?\d+/.test(text)) &&
    !/多少|几笔|哪[些笔]|[？?]|查询|查一下|统计/.test(text)
  )
}

export function monthOf(text: string, now: Date) {
  const explicit =
    /(?:(\d{4})\s*(?:年|[./-])\s*)?(\d{1,2})\s*月/.exec(text) || /(\d{4})[-/](\d{1,2})\b/.exec(text)
  if (explicit) {
    const m = Number(explicit[2])
    if (m < 1 || m > 12) throw new Error('请指定 1 到 12 月')
    return (explicit[1] || String(now.getFullYear())) + '-' + String(m).padStart(2, '0')
  }
  let step = 0
  if (/上上个?月/.test(text)) step = -2
  else if (/上个?月/.test(text)) step = -1
  else if (/下个?月/.test(text)) step = 1
  return nowLocal(new Date(now.getFullYear(), now.getMonth() + step, 1)).slice(0, 7)
}

export function initialDraft(message: string, now = new Date()) {
  const text = clean(message, 250)
  const stripped = text.replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,4}\s*[年月日号]|\d{1,2}:\d{2}/g, ' ')
  const numbers = Array.from(stripped.matchAll(/(?:[¥￥]\s*)?(\d+(?:\.\d+)?)\s*(?:元|块)?/g))
  const amount =
    numbers.length === 1 && /^\d{1,8}(?:\.\d{1,2})?$/.test(numbers[0][1]) ? numbers[0] : null
  let day = nowLocal(now).slice(0, 10)
  if (/昨[天日]/.test(text))
    day = nowLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)).slice(0, 10)
  const date = text.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)
  if (date) {
    try {
      day = localStamp(date[0]).slice(0, 10)
    } catch {
      /* 无效日期由用户核对 */
    }
  }
  const subject = text
    .replace(amount?.[0] || '', '')
    .replace(date?.[0] || '', '')
    .replace(
      /帮我|请|记(?:下|一笔|笔|账)|昨[天日]|今天|用微信(?:支付)?|支付宝|微信(?:支付)?|银行卡|付款|花了|付了|支付了|开销|[,，。:：]/g,
      ' ',
    )
    .trim()
  return {
    amount: amount?.[1] || '',
    merchant: clean(subject),
    source: sourceOf(text) || 'wechat',
    category: categoryOf(text) || '',
    day,
    kind: /退款/.test(text) ? 'refund' : /转账/.test(text) ? 'transfer' : 'expense',
  }
}

let dbPromise: Promise<IDBDatabase> | undefined
function database() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mewpa-ledger', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('profiles')
    request.onerror = () => {
      dbPromise = undefined
      reject(new Error('本机账本无法打开，请检查浏览器存储设置'))
    }
    request.onblocked = () => reject(new Error('请先关闭其他窗口'))
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        dbPromise = undefined
      }
      resolve(request.result)
    }
  })
  return dbPromise
}

// 读取版本号和写入在同一 IndexedDB 事务完成，跨页面冲突时拒绝覆盖。
async function transact(
  profile: string,
  change?: (state: LedgerState) => Entry[] | null,
): Promise<LedgerState> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('profiles', change ? 'readwrite' : 'readonly')
    const store = tx.objectStore('profiles')
    const read = store.get(profile)
    let next: LedgerState
    let error: unknown
    read.onsuccess = () => {
      try {
        const state: LedgerState = read.result ?? { version: 0, rows: [] }
        const result = change?.(state)
        if (result) {
          checkRows(result)
          const rows = result.sort(
            (a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id),
          )
          next = { version: state.version + 1, rows }
          store.put(next, profile)
        } else {
          next = state
        }
      } catch (e) {
        error = e
        tx.abort()
      }
    }
    tx.oncomplete = () => resolve(next)
    tx.onabort = () => reject(error ?? new Error('账本未保存，请检查本机空间后重试'))
  })
}

// 账本资料不接入聊天模型。原生缓冲区只有在本地事务完成之后才可确认。
let nativeTasks: Promise<unknown> = Promise.resolve()
function sequence<T>(fn: () => Promise<T>) {
  const next = nativeTasks.then(fn, fn)
  nativeTasks = next.catch(() => undefined)
  return next
}

async function stopAndClear() {
  if (nativeLedger.available) {
    await nativeLedger.setEnabled(false)
    await nativeLedger.clear()
  }
}

async function sync(profile: string) {
  if (!nativeLedger.available) return { added: 0 }
  let added = 0
  const status = await nativeLedger.status()
  if (!status.enabled || !status.pending) return { added }
  try {
    for (let step = 0; step < 40; step++) {
      const items = await nativeLedger.list()
      if (!items.length) break
      const records = await Promise.all(items.map(fromNotification))
      let committed = 0
      await transact(profile, (state) => {
        const next = planBatch(state.rows, records)
        committed = next.add.length
        return next.add.length ? [...state.rows, ...next.add] : null
      })
      added += committed
      await nativeLedger.ack(items.map((r) => r.id))
    }
  } finally {
    if (added && typeof window !== 'undefined') window.dispatchEvent(new Event('ledger-updated'))
  }
  return { added }
}

export class LedgerEngine {
  async handle(profileId: string, op: string, payload?: unknown): Promise<unknown> {
    checkProfile(profileId)
    if (op === 'read' || op === 'sync') {
      object(payload ?? {}, [])
      return op === 'read' ? transact(profileId) : sequence(() => sync(profileId))
    }
    if (!['commit', 'replace', 'clear'].includes(op)) throw new Error('不支持的月簿操作')
    const data = object(
      payload,
      op === 'commit'
        ? ['expected', 'put', 'remove']
        : op === 'replace'
          ? ['expected', 'text']
          : ['expected'],
    )
    const expected = checkVersion(data.expected)
    if (op === 'replace' && (typeof data.text !== 'string' || data.text.length > 80 * 1024 * 1024))
      throw new Error('无效的月簿备份')
    const replacement = op === 'replace' ? restore(data.text as string) : undefined
    if (replacement && !replacement.length) throw new Error('不能用空备份覆盖现有账目')
    const save = () =>
      transact(profileId, (state) => {
        if (state.version !== expected) throw new Error('账本有更新，请刷新后再确认')
        if (op === 'clear') return []
        return replacement ?? update(state.rows, data)
      })
    if (op !== 'clear') return save()
    return sequence(async () => {
      if ((await transact(profileId)).version !== expected) throw new Error('账本有更新，请刷新后再确认')
      await stopAndClear()
      return save()
    })
  }

  async purge(profileId: string): Promise<void> {
    checkProfile(profileId)
    await sequence(async () => {
      await stopAndClear()
      await transact(profileId, () => [])
    })
  }

  async answer(profileId: string, text: string, now: Date): Promise<string | null> {
    checkProfile(profileId)
    const q = text.trim()
    if (!q || q.length > 240 || /写(?:一|篇)|开发|插件|编程|写代码|做一款|设计一款/.test(q)) return null
    if (isLedgerAction(q)) return '请在月簿中核对金额、日期和用途并确认。当前没有修改任何账目。'
    if (/财政|全国|全市|政府|人均|行业报告|写一份/.test(q)) return null
    if (!scopePrompt.test(q) && !(categoryOf(q) && /占比|明细|多少钱/.test(q))) return null
    if ((q.match(/(?:本|上个?|下个?|这个|\d{1,2})月/g) || []).length > 1)
      return '请一次选择一个月查询，便于准确对账。'
    if (channels.filter(([r]) => r.test(q)).length > 1)
      return '请分别查询不同渠道，或说“本月消费按渠道统计”。'
    if (/去年|前年|本周|上周|近.{1,3}天|天内|季度|全年|总资产|余额|工资|收入/.test(q))
      return '月簿目前按月统计净支出。可以问“上月微信餐饮花了多少”。'
    const source = sourceOf(q),
      category = categoryOf(q)
    let month
    try {
      month = monthOf(q, now)
    } catch {
      return '请用有效的年月查询，例如“2026 年 3 月支出”。'
    }
    const entries = (await transact(profileId)).rows
    const rows = entries.filter(
      (r) => (!source || r.source === source) && (!category || category === r.category),
    )
    let day = /今[天日]|昨[天日]/.test(q)
      ? nowLocal(
          new Date(now.getFullYear(), now.getMonth(), now.getDate() - (/昨/.test(q) ? 1 : 0)),
        ).slice(0, 10)
      : ''
    const date = q.match(/(?:月\s*|(?:\d{4})[-/]\d{1,2}[-/])(\d{1,2})(?:\s*[日号]|\b)/)
    if (date) {
      try {
        day = localStamp(month + '-' + date[1]).slice(0, 10)
      } catch {
        return '请输入有效的账单日期。'
      }
    }
    if (day) month = day.slice(0, 7)
    const report = summarize(
      rows.filter((r) => !day || r.occurredAt.slice(0, 10) === day),
      month,
    )
    const money = (c: number) => (c / 100).toFixed(2) + ' 元'
    const about = [day || month, source ? SOURCES[source] : '', category || ''].filter(Boolean).join(' ')
    const all =
      category && /占比/.test(q)
        ? summarize(
            entries.filter(
              (r) => (!source || r.source === source) && (!day || r.occurredAt.startsWith(day)),
            ),
            month,
          ).gross
        : 0
    const extra = report.pending ? '另有 ' + report.pending + ' 笔待核对，暂未计入。' : ''
    if (!report.count && !report.refunds) return about + ' 暂无已确认的消费或退款记录。' + extra
    const overview =
      about +
      ' 净支出 ' +
      money(report.net) +
      '。共 ' +
      report.count +
      ' 笔支出，合计 ' +
      money(report.gross) +
      '，退款 ' +
      money(report.refunds) +
      '。'
    const byChannel = Object.entries(report.channels)
      .sort((a, b) => b[1] - a[1])
      .map(([key, n]) => SOURCES[key as Source] + ' ' + money(n))
    const byCategory = report.categories.map((r) => r.category + ' ' + money(r.amount))
    const details = /分类|类别|花在哪|占比|最多/.test(q)
      ? byCategory
      : /渠道|平台|支付方式/.test(q)
        ? byChannel
        : []
    return (
      overview +
      (all ? '占同期消费原额的 ' + ((report.gross * 100) / all).toFixed(1) + '%。' : '') +
      (details.length ? '按消费原额，' + details.join('，') + '。' : '') +
      extra
    )
  }
}
