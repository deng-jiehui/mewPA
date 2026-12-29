import type { z } from 'zod'
import { header, splitCSV } from '../ledger/bills'
import type { tools } from './fileToolWire'

export type Table = { name: string; columns: string[]; rows: string[][] }
type Query = z.infer<typeof tools.query_table>
type Aggregate = z.infer<typeof tools.aggregate_table>

function sheet(name: string, data: string[][]): Table {
  const billHeader = data.slice(0, 120).findIndex((r) => header(r))
  // 纯数值或日期开头的数据行不能作为目录，保留其原始行号。
  const noHeader =
    data[0]?.length === 1 ||
    data[0]?.some((v) => v.length > 60 || /^[+-]?\d+(?:[./:-]\d+)*(?:\s.*)?$/.test(v))
  const start = billHeader >= 0 ? billHeader : noHeader ? -1 : 0
  const names = data[start] ?? []
  const width = data.reduce((n, r) => Math.max(n, r.length), 0)
  const columns = Array.from({ length: width }, (_, i) => {
    const key = names[i]?.trim()
    return !key || names.indexOf(key) !== i ? '列' + (i + 1) : key
  })
  return { name, columns, rows: data.slice(start + 1) }
}
export function parseTables(text: string, format: string): Table[] {
  if (format === 'json' || format === 'jsonl') {
    const items: unknown[] =
      format === 'json'
        ? JSON.parse(text)
        : text
            .split('\n')
            .filter((l) => l.trim())
            .map((l) => JSON.parse(l))
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 30000 ||
      !items.every((r) => r && typeof r === 'object' && !Array.isArray(r))
    )
      return []
    const columns = [...new Set(items.flatMap((r) => Object.keys(r as object)))]
    if (columns.length > 96 || columns.length * items.length > 200000) return []
    const rows = items.map((row) =>
      columns.map((c) => {
        if (!Object.hasOwn(row as object, c)) return ''
        const v = (row as Record<string, unknown>)[c]
        return typeof v === 'string' ? v : JSON.stringify(v)
      }),
    )
    return [{ name: '数据', columns, rows }]
  }
  if (!['xlsx', 'csv', 'tsv'].includes(format)) return []
  const rows = splitCSV(text, format === 'csv' ? ',' : '\t')
  const result: Table[] = []
  let name = '数据',
    data: string[][] = []
  for (const { cells } of rows) {
    const marker = format === 'xlsx' && cells.length === 1 && cells[0].match(/^【工作表 · (.+)】$/)
    if (marker) {
      if (data.length) result.push(sheet(name, data))
      name = marker[1]
      data = []
    } else data.push(cells)
  }
  if (data.length) result.push(sheet(name, data))
  return result
}

const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()
function column(t: Table, key: string) {
  const found = t.columns.findIndex((c) => normalize(c) === normalize(key))
  if (found < 0) throw Error('未找到列，请先查看实际表头')
  return found
}
// 至多六位小数，以整数累加，货币不使用浮点加法。
const scale = 1000000n
function numeric(raw: string) {
  const s = normalize(raw)
    .replace(/^[¥￥$]\s*/, '')
    .replace(/元$/, '')
  if (!/^[+-]?(?:\d{1,18}|\d{1,3}(?:,\d{3}){1,5})(?:\.\d{1,6})?$/.test(s)) return
  const [a, b = ''] = s.replaceAll(',', '').replace(/^[+-]/, '').split('.')
  return (s.startsWith('-') ? -1n : 1n) * (BigInt(a) * scale + BigInt(b.padEnd(6, '0')))
}
function show(n: bigint) {
  const value = n < 0n ? -n : n
  return (
    (n < 0n ? '-' : '') +
    String(value / scale) +
    '.' +
    String(value % scale)
      .padStart(6, '0')
      .replace(/0+$/, '')
      .padEnd(2, '0')
  )
}
function compare(a: string, b: string) {
  const x = numeric(a),
    y = numeric(b)
  return x !== undefined && y !== undefined
    ? Number(x - y)
    : normalize(a).localeCompare(normalize(b), 'zh-CN', { numeric: true })
}
export function tableResult(tables: Table[], args: Query | Aggregate) {
  const t = args.sheet
    ? tables.find((t) => t.name === args.sheet)
    : tables.length === 1
      ? tables[0]
      : undefined
  if (!t) throw Error('请按目录指定正确的工作表名称')
  const filters = (args.filters ?? []).map((f) => ({
    ...f,
    value: String(f.value),
    index: column(t, f.column),
  }))
  const selected = 'rows' in args ? args.rows : undefined
  const matches = (selected ? selected.map((i) => i - 1) : t.rows.map((_, i) => i)).filter(
    (i) =>
      t.rows[i] &&
      filters.every((f) => {
        const cell = t.rows[i][f.index] ?? ''
        const a = normalize(cell),
          b = normalize(f.value)
        if (
          f.op &&
          ['gt', 'gte', 'lt', 'lte'].includes(f.op) &&
          numeric(b) !== undefined &&
          numeric(a) === undefined
        )
          return false
        switch (f.op) {
          case 'contains':
            return a.includes(b)
          case 'starts':
            return a.startsWith(b)
          case 'gt':
            return compare(cell, b) > 0
          case 'gte':
            return compare(cell, b) >= 0
          case 'lt':
            return compare(cell, b) < 0
          case 'lte':
            return compare(cell, b) <= 0
          default:
            return a === b
        }
      }),
  )
  if (!matches.length && filters.length) {
    // 无匹配时只提示相近的筛选值，避免为核对拼写额外读取整行。
    const suggestions = filters.flatMap((f) => {
      if (f.op && f.op !== 'eq') return []
      const term = normalize(f.value)
      const options = new Set<string>()
      for (const row of t.rows) {
        const value = row[f.index]
        if (!value || value.length > 24 || !term) continue
        const key = normalize(value)
        if (term.includes(key) || key.includes(term)) options.add(value)
        if (options.size === 4) break
      }
      return options.size ? [{ column: f.column, candidates: [...options] }] : []
    })
    return { sheet: t.name, matched: 0, suggestions }
  }
  const order = args.order === 'asc' ? 1 : -1
  if (!('metric' in args)) {
    const cols = args.columns ? args.columns.map((c) => column(t, c)) : t.columns.map((_, i) => i)
    if (args.sortBy) {
      const by = column(t, args.sortBy)
      matches.sort((a, b) => order * compare(t.rows[a][by] ?? '', t.rows[b][by] ?? ''))
    }
    const offset = args.offset ?? 0
    const rows = matches
      .slice(offset, offset + (args.limit ?? 10))
      .map((i) => [i + 1, ...cols.map((c) => t.rows[i][c] ?? '')])
    return {
      sheet: t.name,
      matched: matches.length,
      columns: ['数据序号', ...cols.map((i) => t.columns[i])],
      rows,
      more: offset + rows.length < matches.length,
    }
  }
  const by = args.groupBy ? column(t, args.groupBy) : -1
  const target = args.metric === 'count' ? -1 : column(t, args.column ?? '')
  const groups = new Map<string, { count: number; value: bigint }>()
  let skipped = 0
  for (const i of matches) {
    const row = t.rows[i]
    const group = by === -1 ? '全部' : row[by] || '（空）'
    const n = target < 0 ? scale : numeric(row[target] ?? '')
    if (n === undefined) {
      skipped++
      continue
    }
    const old = groups.get(group)
    const value = !old
      ? n
      : args.metric === 'min'
        ? n < old.value
          ? n
          : old.value
        : args.metric === 'max'
          ? n > old.value
            ? n
            : old.value
          : old.value + n
    groups.set(group, { value, count: (old?.count ?? 0) + 1 })
  }
  const sorted = [...groups]
    .map(([group, { count, value }]) => ({
      group,
      count,
      value: args.metric === 'avg' ? value / BigInt(count) : value,
    }))
    .sort((a, b) => order * Number(a.value - b.value))
  return {
    sheet: t.name,
    metric: args.metric,
    matched: matches.length,
    skipped,
    groups: groups.size,
    values: sorted
      .slice(0, args.limit ?? 25)
      .map((g) => [g.group, args.metric === 'count' ? g.count : show(g.value), g.count]),
  }
}
