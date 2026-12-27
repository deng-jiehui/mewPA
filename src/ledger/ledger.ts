// 存储和汇总全用人民币分；交易月份按平台显示的本地日期划分。
export const SOURCES = { wechat: '微信支付', alipay: '支付宝', cash: '现金', card: '银行卡' }
export const KINDS = {
  expense: '支出',
  refund: '退款',
  transfer: '转账',
  income: '收入',
  ignored: '不计入',
}
export const REASONS = {
  duplicate: '可能重复',
  transfer: '转账待核对',
  unknown: '用途待确认',
  status: '退款状态待确认',
}
export const CATEGORIES = [
  '餐饮',
  '交通',
  '购物',
  '生活',
  '住房',
  '娱乐',
  '医疗',
  '学习',
  '人情',
  '旅行',
  '其他',
]
export type Source = keyof typeof SOURCES
export type Kind = keyof typeof KINDS
export type Pending = keyof typeof REASONS | ''
export interface Entry {
  id: string
  source: Source
  kind: Kind
  pending: Pending
  origin: 'manual' | 'bill' | 'notification'
  occurredAt: string
  amountFen: number
  merchant: string
  description: string
  category: string
  note: string
  keys: string[]
  candidates?: string[]
}
export interface NativeReceipt {
  id: string
  source: 'wechat' | 'alipay'
  kind: 'expense' | 'refund' | 'transfer' | 'income' | 'unknown'
  amountFen: number
  occurredAt: string
  merchant?: string
  description?: string
}
export type LedgerState = { version: number; rows: Entry[] }
export type LedgerChanges = { put?: Entry[]; remove?: string[]; clear?: boolean }

export const LIMIT = 100000

const rules: [string, RegExp][] = [
  ['医疗', /药房|药业|医疗|医药|医院|诊所|挂号/],
  ['学习', /书店|图书|培训|学校|课程|学费|教育/],
  ['住房', /房租|租金|物业|公寓|房贷/],
  ['旅行', /酒店|宾馆|航空|机票|12306|铁路|携程|民宿/],
  ['交通', /滴滴|打车|出行|地铁|公交|停车|交通|加油|充电桩|单车|过路费/],
  ['餐饮', /餐饮|餐厅|外卖|食堂|咖啡|拉面|面馆|奶茶|喜茶|瑞幸|美食|饭店|小吃|餐馆|肯德基|麦当劳|茶饮/],
  ['娱乐', /游戏|电影|音乐|视频|娱乐|剧院|演出|运动/],
  ['生活', /快递|生活|话费|燃气|水费|电费|家政|洗衣|通信|宽带|缴费/],
  ['购物', /淘宝|天猫|购物|商场|京东|拼多多|超市|服饰|百货|便利店|数码|商店|日用/],
  ['人情', /红包|人情|礼物|礼金/],
]

export function categorize(...parts: string[]) {
  for (const text of parts) {
    if (!text) continue
    const match = rules.find(([, pattern]) => pattern.test(text))
    if (match) return match[0]
  }
  return '其他'
}

export function toFen(value: string | number) {
  const text = String(value)
    .trim()
    .replace(/^[￥¥]\s*/, '')
    .replace(/元$/, '')
  if (!/^(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(text)) {
    throw new Error('金额格式不正确，最多保留两位小数')
  }
  const [whole, decimal = ''] = text.replaceAll(',', '').split('.')
  const cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'))
  if (!validFen(cents)) throw new Error('金额须在 0.01 到 99,999,999.99 元之间')
  return cents
}

const validFen = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 10000000000
const pad = (n: number) => String(n).padStart(2, '0')
export function nowLocal(date = new Date()) {
  return (
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') +
    ' ' +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':')
  )
}

export function localStamp(value: unknown) {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    String(value).trim(),
  )
  if (!match) throw new Error('时间格式不正确')
  const [year, month, day, h, m, s] = match.slice(1).map((n) => Number(n || 0))
  if (
    year < 1900 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
    h > 23 ||
    m > 59 ||
    s > 59
  ) {
    throw new Error('无效日期或时间')
  }
  return [year, pad(month), pad(day)].join('-') + ' ' + [h, m, s].map(pad).join(':')
}

function stampNumber(when: string) {
  // 用 UTC 作时间差运算，不对账单字段做时区转换。
  return Date.parse(when.replace(' ', 'T') + 'Z')
}

export function summarize(rows: Entry[], month: string) {
  let gross = 0,
    refunds = 0,
    count = 0,
    pending = 0
  const categories = new Map<string, number>(),
    channels = new Map<Source, number>(),
    daily = new Map<number, number>()
  for (const row of rows) {
    if (row.occurredAt.slice(0, 7) !== month) continue
    if (row.pending) {
      pending++
      continue
    }
    if (row.kind === 'refund') {
      refunds += row.amountFen
      continue
    }
    if (row.kind !== 'expense') continue
    count++
    gross += row.amountFen
    const day = Number(row.occurredAt.slice(8, 10))
    categories.set(row.category, (categories.get(row.category) || 0) + row.amountFen)
    channels.set(row.source, (channels.get(row.source) || 0) + row.amountFen)
    daily.set(day, (daily.get(day) || 0) + row.amountFen)
  }
  return {
    gross,
    refunds,
    count,
    net: gross - refunds,
    pending,
    categories: Array.from(categories, ([category, amount]) => ({ category, amount })).sort(
      (a, b) => b.amount - a.amount,
    ),
    channels: Object.fromEntries(channels),
    daily: Object.fromEntries(daily),
  }
}

export function id() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('')
}

export async function fingerprint(prefix: string, fields: unknown[]) {
  if (!globalThis.crypto?.subtle) throw new Error('请通过 HTTPS、手机应用或本机回环地址打开，再导入账单')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(fields)))
  return (
    prefix + ':' + Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  )
}

export function clean(value: unknown, limit = 120) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, limit)
}

export async function fromNotification(data: unknown): Promise<Entry> {
  const input = data as NativeReceipt
  if (
    !input ||
    typeof input.id !== 'string' ||
    !input.id.trim() ||
    input.id.length > 1024 ||
    !['wechat', 'alipay'].includes(input.source) ||
    !validFen(input.amountFen) ||
    !['expense', 'transfer', 'income', 'refund', 'unknown'].includes(input.kind)
  ) {
    throw new Error('收到无法识别的通知，已保留待处理')
  }
  const { source, amountFen, kind } = input
  const merchant = clean(input.merchant) || SOURCES[source]
  const description = clean(input.description, 240)
  const pending: Pending = kind === 'transfer' || kind === 'unknown' ? kind : ''
  return {
    id: id(),
    source,
    amountFen,
    merchant,
    description,
    note: '',
    origin: 'notification',
    occurredAt: localStamp(input.occurredAt),
    kind: kind === 'unknown' ? 'expense' : kind,
    category: categorize(merchant, description),
    pending,
    keys: [await fingerprint('n', [source, input.id])],
  }
}

function bucketKey(row: Entry) {
  const side = row.kind === 'refund' ? 'refund' : row.kind === 'income' ? 'in' : 'out'
  return [row.source, row.amountFen, side].join('|')
}

// 唯一键优先。跨渠道或同平台的不同支付订单永不自动合并。
// 采用按五分钟分桶的近似匹配，避免全量账本与每条导入逐行比较。
export function planBatch(existing: Entry[], incoming: Entry[]) {
  const known = new Map<string, Entry>()
  for (const record of existing) for (const key of record.keys) known.set(key, record)
  const index = new Map<string, Entry[]>()
  const add: Entry[] = []
  let duplicates = 0,
    changed = 0
  const slot = (row: Entry) => Math.floor(stampNumber(row.occurredAt) / 300000)
  function remember(row: Entry) {
    if (row.kind === 'ignored') return
    const key = bucketKey(row) + '|' + row.origin + '|' + slot(row)
    if (!index.has(key)) index.set(key, [])
    index.get(key)!.push(row)
  }
  for (const row of existing) remember(row)
  for (const row of incoming) {
    const matchingKey = row.keys.find((k) => known.has(k))
    if (matchingKey) {
      duplicates++
      const old = known.get(matchingKey)!
      if (old.amountFen !== row.amountFen || (row.pending === 'status' && old.pending !== 'status'))
        changed++
      continue
    }
    const candidates = []
    const tick = slot(row)
    for (const source of ['bill', 'notification', 'manual']) {
      if (source === row.origin && source !== 'notification') continue
      if (candidates.length >= 5) break
      for (const i of [tick, tick - 1, tick + 1]) {
        const possible = index.get(bucketKey(row) + '|' + source + '|' + i) || []
        for (const prev of possible) {
          if (Math.abs(stampNumber(prev.occurredAt) - stampNumber(row.occurredAt)) <= 300000) {
            candidates.push(prev.id)
            if (candidates.length >= 5) break
          }
        }
        if (candidates.length >= 5) break
      }
    }
    const planned: Entry = candidates.length ? { ...row, pending: 'duplicate', candidates } : row
    add.push(planned)
    for (const key of row.keys) known.set(key, row)
    remember(planned)
  }
  if (add.length + existing.length > LIMIT) throw new Error('条目超过十万笔，请先备份并整理旧记录')
  return { add, duplicates, changed }
}

export function mergeDuplicate(rows: Entry[], id: string, target: string) {
  const current = rows.find((r) => r.id === id)
  const prev = rows.find((r) => r.id === target)
  if (
    !current?.pending ||
    !prev ||
    !current.candidates?.includes(target) ||
    id === target ||
    bucketKey(current) !== bucketKey(prev) ||
    prev.kind === 'ignored' ||
    Math.abs(stampNumber(current.occurredAt) - stampNumber(prev.occurredAt)) > 300000
  ) {
    throw new Error('目标已经变化，请重新核对')
  }
  return rows
    .filter((r) => r.id !== id)
    .map((r) => {
      if (r.id === target) return { ...r, keys: [...new Set([...r.keys, ...current.keys])] }
      if (!r.candidates?.includes(id)) return r
      return { ...r, candidates: [...new Set(r.candidates.map((k) => (k === id ? target : k)))] }
    })
}

export function validateEntry(value: unknown): Entry {
  const r = value as Entry
  const goodId = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(v)
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
  const ok =
    r &&
    goodId(r.id) &&
    typeof r.source === 'string' &&
    typeof r.kind === 'string' &&
    typeof r.pending === 'string' &&
    Object.hasOwn(SOURCES, r.source) &&
    Object.hasOwn(KINDS, r.kind) &&
    CATEGORIES.includes(r.category) &&
    ['manual', 'bill', 'notification'].includes(r.origin) &&
    text(r.merchant, 120) &&
    r.merchant.trim() &&
    text(r.description, 240) &&
    text(r.note, 240) &&
    text(r.occurredAt, 19) &&
    localStamp(r.occurredAt) === r.occurredAt &&
    validFen(r.amountFen) &&
    (r.pending === '' || Object.hasOwn(REASONS, r.pending)) &&
    Array.isArray(r.keys) &&
    r.keys.every((k) => typeof k === 'string' && /^[brn]:[0-9a-f]{64}$/.test(k)) &&
    (r.candidates === undefined ||
      (Array.isArray(r.candidates) && r.candidates.length <= 5 && r.candidates.every(goodId)))
  if (!ok) throw new Error('账目字段无效，未改动原有数据')
  const {
    id,
    source,
    kind,
    category,
    origin,
    merchant,
    description,
    note,
    occurredAt,
    amountFen,
    pending,
    keys,
  } = r
  return {
    id,
    source,
    kind,
    category,
    origin,
    merchant,
    description,
    note,
    occurredAt,
    amountFen,
    pending,
    keys,
    ...(r.candidates ? { candidates: r.candidates } : {}),
  }
}

export function backup(rows: Entry[]) {
  return JSON.stringify({
    version: 'mewpa-ledger-1',
    createdAt: new Date().toISOString(),
    entries: rows,
  })
}

export function restore(text: string): Entry[] {
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error('无法解析文件，请选择月簿 JSON 备份')
  }
  if (
    !payload ||
    !['mewpa-ledger-1', 'yuebu-1'].includes(payload.version) ||
    !Array.isArray(payload.entries) ||
    payload.entries.length > LIMIT
  )
    throw new Error('不支持的备份格式或条目过多')
  const ids = new Set(),
    keys = new Set()
  return payload.entries.map((item: unknown) => {
    const row = validateEntry(item)
    if (ids.has(row.id)) throw new Error('备份包含重复的条目标识')
    ids.add(row.id)
    for (const key of row.keys) {
      if (keys.has(key)) throw new Error('备份包含重复的交易标识')
      keys.add(key)
    }
    return row
  })
}

function csvText(value: unknown) {
  const text = String(value)
  const safe = /^\s*[=+\-@\t\r]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function csvExport(rows: Entry[]) {
  const header = [
    '时间',
    '商户或对象',
    '分类',
    '支付渠道',
    '类型',
    '金额（元）',
    '状态',
    '来源',
    '说明',
    '备注',
  ]
  const origins = { manual: '手动', bill: '账单', notification: '通知' }
  return (
    '\uFEFF' +
    [
      header,
      ...rows.map((r) => [
        r.occurredAt,
        r.merchant,
        r.category,
        SOURCES[r.source],
        KINDS[r.kind],
        (r.amountFen / 100).toFixed(2),
        (r.pending ? REASONS[r.pending] : '') || '已确认',
        origins[r.origin],
        r.description,
        r.note,
      ]),
    ]
      .map((row) => row.map(csvText).join(','))
      .join('\r\n')
  )
}
