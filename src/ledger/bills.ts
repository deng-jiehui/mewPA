import { categorize, clean, fingerprint, id, localStamp, toFen } from './ledger'

import type { Entry } from './ledger'

export type SheetRow = { line: number; cells: string[] }
export type BillReport = {
  source: 'wechat' | 'alipay'
  rows: Entry[]
  ignored: number
  invalid: number
  errors: { line: number; reason: string }[]
}

export const MAX_FILE = 12 * 1024 * 1024
const MAX_ROWS = 30000
const field = (value: string) =>
  clean(value, 2000).replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')')
const missing = (value: string) => !value || ['/', '-', '--', '无'].includes(value)

export function decodeCSV(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 254)
    return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  for (const label of ['utf-8', 'gb18030']) {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes)
    } catch {
      /* 继续尝试下一个账单编码 */
    }
  }
  throw new Error('未识别文件编码，请使用原始 CSV 或 UTF-8 文本')
}

// 支持引号中逗号、换行、转义双引号和末尾空字段。遇到破损引号整批停止。
export function splitCSV(text: string, separator?: ',' | '\t') {
  const delimiter = separator ?? (/交易(?:创建)?时间[ \t]*\t/.test(text) ? '\t' : ',')
  const rows: SheetRow[] = []
  let row: string[] = [],
    cell = '',
    quoted = false,
    line = 1,
    start = 1
  function pushCell() {
    if (row.length >= (separator ? 256 : 96)) throw new Error('单行列数超过限制，请核对账单格式')
    row.push(cell.trim())
    cell = ''
  }
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted && ch === '"') {
      if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else {
        quoted = false
      }
    } else if (!quoted && ch === '"' && !cell.trim()) {
      quoted = true
      cell = ''
    } else if (!quoted && ch === delimiter) {
      pushCell()
    } else if (!quoted && ch === '\n') {
      pushCell()
      if (row.some(Boolean)) rows.push({ line: start, cells: row })
      row = []
      start = line + 1
    } else {
      if (cell.length > 12000) throw new Error('字段过长，请重新下载原始账单')
      cell += ch
    }
    if (ch === '\n') line++
    if (rows.length > MAX_ROWS + 200) throw new Error('单次最多导入三万行，请缩短账单时段')
  }
  if (quoted) throw new Error('CSV 存在未闭合的引号，请重新导出')
  pushCell()
  if (row.some(Boolean)) rows.push({ line: start, cells: row })
  return rows
}

export function header(cells: string[]) {
  const names = cells.map(field)
  const index = (...labels: string[]) => names.findIndex((n) => labels.includes(n))
  const map = {
    time: index('交易时间', '交易创建时间'),
    type: index('交易分类', '交易类型', '分类'),
    merchant: index('交易对方'),
    description: index('商品说明', '商品', '商品名称'),
    direction: index('收/支', '收支', '收支类型'),
    amount: index('金额(元)', '金额', '交易金额(元)'),
    status: index('当前状态', '交易状态', '状态'),
    trade: index('交易单号', '交易订单号', '交易号'),
  }
  if ([map.time, map.merchant, map.amount, map.direction, map.status].some((i) => i < 0)) return null
  const wx = names.includes('当前状态') || names.includes('微信支付订单号')
  const alipay =
    names.includes('交易分类') ||
    names.includes('交易订单号') ||
    names.includes('对方账号') ||
    names.includes('收/付款方式')
  if (wx === alipay) return null
  return { source: wx ? 'wechat' : 'alipay', map } as const
}

export function interpret(
  type: string,
  direction: string,
  status: string,
  description: string,
): Pick<Entry, 'kind' | 'pending'> | null {
  if (/失败|关闭|撤销|已取消|已过期|未支付|未付款|待付款|等待付款|作废|已退还|对方已拒收/.test(status))
    return null
  const out = /^(支出|付款|转出)$/.test(direction)
  const income = /^(收入|收款|转入)$/.test(direction)
  const transfer =
    /转账|红包|亲属卡|亲情卡|AA收款|群收款|二维码收款/.test(type) ||
    /^(转账|红包|普通转账|微信转账|支付宝转账)$/.test(description)
  const refund =
    /退款|退费|退货/.test(type) || /退款|退费/.test(status) || /^退款[-:：]/.test(description)
  const done =
    /交易成功|支付成功|转账成功|收款成功|对方已收钱|已收款|已转账|已存入|已到账|已完成|已支付|已领取|已签收|退款成功|退费成功|退款到账|已退款|已退回/.test(
      status,
    )
  if (refund) {
    if (out) return { kind: 'expense', pending: 'status' }
    return { kind: 'refund', pending: done ? '' : 'status' }
  }
  if (/提现|零钱充值|余额充值|充值到余额|转入余额宝|转出余额宝|基金申购|信用卡还款|花呗还款/.test(type))
    return null
  if (transfer && /已退回|退还/.test(status)) return null
  if (income) return { kind: 'income', pending: done ? '' : 'unknown' }
  if (transfer) return { kind: 'transfer', pending: 'transfer' }
  if (!out && /不计收支|不计入收支|^\/$/.test(direction)) return null
  return { kind: 'expense', pending: out && done ? '' : 'unknown' }
}

export async function parseRows(data: SheetRow[]): Promise<BillReport> {
  const start = data.slice(0, 120).findIndex((row) => header(row.cells))
  if (start < 0) throw new Error('找不到微信支付或支付宝的账单表头，请使用“用于个人对账”的原始文件')
  const { source, map } = header(data[start].cells)!
  const rows: Entry[] = [],
    errors: BillReport['errors'] = [],
    seen = new Map<string, number>()
  let ignored = 0,
    invalid = 0
  if (data.length - start - 1 > MAX_ROWS) throw new Error('单次最多导入三万行，请缩短账单时段')
  for (const { line, cells } of data.slice(start + 1)) {
    const take = (k: keyof typeof map) => clean(cells[map[k]], 240)
    if (!cells.some(Boolean) || /^[=-]{4}/.test(take('time'))) continue
    if (take('time') === '交易时间') {
      if (JSON.stringify(header(cells)) !== JSON.stringify({ source, map }))
        throw new Error('同一文件混有不同表头，请分别导入')
      continue
    }
    const rawType = take('type'),
      rawDesc = take('description'),
      rawParty = take('merchant')
    const state = interpret(rawType, take('direction'), take('status'), rawDesc)
    if (!state) {
      ignored++
      continue
    }
    let occurredAt, amountFen
    try {
      occurredAt = localStamp(take('time'))
      amountFen = toFen(take('amount'))
    } catch (error) {
      invalid++
      if (errors.length < 5)
        errors.push({ line, reason: error instanceof Error ? error.message : '格式异常' })
      continue
    }
    const merchant = clean(missing(rawParty) ? (missing(rawType) ? '未注明商户' : rawType) : rawParty)
    const description = missing(rawDesc) ? '' : rawDesc
    const trade = take('trade').replace(/^['’]/, '')
    // 订单标识只在内存中用于计算摘要，不写入账本。退款单与原消费可能共用订单号。
    const side = state.kind === 'refund' ? 'refund' : state.kind === 'income' ? 'in' : 'out'
    let key
    if (!missing(trade) && !/^\d+(\.\d+)?e[+-]?\d+$/i.test(trade)) {
      const identity: unknown[] = [source, side, trade]
      if (side === 'refund') identity.push(occurredAt, amountFen)
      key = await fingerprint('b', identity)
    } else {
      const fields = [source, side, occurredAt, amountFen, merchant, description]
      const signature = JSON.stringify(fields)
      const count = seen.get(signature) || 0
      seen.set(signature, count + 1)
      key = await fingerprint('r', [...fields, count])
    }
    rows.push({
      id: id(),
      source,
      origin: 'bill',
      occurredAt,
      amountFen,
      merchant,
      description,
      note: '',
      category: categorize(rawType, merchant, description),
      keys: [key],
      ...state,
    })
  }
  return { source, rows, ignored, invalid, errors }
}

export async function parseCSV(text: string) {
  if (text.length > MAX_FILE) throw new Error('账单过大，请缩短时段')
  return parseRows(splitCSV(text))
}

export async function parseFile(file: File) {
  if (!file.size || file.size > MAX_FILE) throw new Error('请选择非空且不超过 12 MB 的账单')
  if (/\.zip$/i.test(file.name))
    throw new Error('请先用系统文件工具解压邮件附件，再选择里面的 CSV 或 XLSX')
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('仅支持微信或支付宝的 CSV、XLSX 文件')
  const data = new Uint8Array(await file.arrayBuffer())
  if (/\.xlsx$/i.test(file.name)) {
    const { readWorkbook } = await import('./workbook')
    return parseRows(readWorkbook(data))
  }
  if (data[0] === 80 && data[1] === 75) throw new Error('文件仍是压缩包，请先解压')
  return parseCSV(decodeCSV(data))
}
