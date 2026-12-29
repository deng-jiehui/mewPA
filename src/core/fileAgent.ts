import { bm25 } from './ranking'
import {
  attachmentHistory,
  type AttachmentContext,
  type AttachmentSource,
  type StatementSource,
} from './attachmentContext'
import { statementSummary } from './ledgerChat'
import { parseTables, tableResult, type Table } from './fileTable'
import {
  agentRequest,
  maxSteps,
  showStep,
  streamAgent,
  tools,
  unpackStep,
  type AgentRequest,
  type ToolCall,
  type FileTool,
} from './fileToolWire'
import { toolLabels } from './fileToolLabels'
import { FileDeliveryError } from './fileWire'
import { trustedEndpoint, NetworkError } from './http'
import { streamRelay } from './relay'
import type { Session } from './agent'
import type { Settings, Trace } from './state'
import { audienceFor } from './context'

interface Resource {
  name: string
  text: string
  scope: string
  image?: string
  bill?: StatementSource
  tables?: Table[]
}
function filesFor(source: AttachmentSource): Resource[] {
  switch (source.kind) {
    case 'files':
      return source.files.map((f) => ({
        name: f.name,
        text: f.content,
        scope: f.partial ? '仅限节选' : '提取文字',
      }))
    case 'pictures':
      return source.pictures.map((image) => ({ name: '图片', text: '', scope: '压缩图片', image }))
    case 'audio':
      return [{ name: '音频转写', text: source.transcript, scope: '转写文字' }]
    case 'statement':
      return source.full
        ? [{ name: '账单', text: source.statement.fileText, bill: source, scope: '可查询明细' }]
        : [{ name: '账单汇总', text: source.summary, scope: '仅汇总，无原表' }]
  }
}
function tablesOf(r: Resource) {
  if (r.scope === '仅限节选') return []
  const format = r.bill
    ? r.text.startsWith('【工作表 · ')
      ? 'xlsx'
      : r.text.match(/交易(?:创建)?时间[ \t]*\t/)
        ? 'tsv'
        : 'csv'
    : (r.name.split('.').at(-1)?.toLowerCase() ?? '')
  try {
    return parseTables(r.text, format)
  } catch {
    return []
  }
}
function catalogue(files: Resource[], detail = false) {
  return files.map((r, i) => {
    r.tables ??= tablesOf(r)
    const pages = r.text.match(/【(?:第 \d+ 页|幻灯片 \d+)】/g)?.length
    return {
      file: i + 1,
      name: r.name,
      scope: r.scope,
      chars: r.text.length || undefined,
      pages,
      month: r.bill ? r.bill.month || 'all' : undefined,
      tables: r.tables.length
        ? r.tables.slice(0, detail ? 20 : 5).map((t) => ({
            sheet: t.name,
            rows: t.rows.length,
            columns: t.columns.slice(0, detail ? 96 : 18).map((c) => c.slice(0, 60)),
          }))
        : undefined,
    }
  })
}
function readText(text: string, raw: unknown, whole: boolean) {
  const a = tools.read_file.parse(raw)
  if (a.whole) {
    if (!whole) throw Error('未要求发送全文，请检索或分段读取')
    return text
  }
  if (a.page) {
    const pages = text.split(/(?=【(?:第 \d+ 页|幻灯片 \d+)】)/)
    const found = pages.find(
      (p) => p.startsWith('【第 ' + a.page + ' 页】') || p.startsWith('【幻灯片 ' + a.page + '】'),
    )
    if (!found) throw Error('无此页，文本文档请按行或检索读取')
    text = found
  }
  const size = a.length ?? 4000
  if (a.overview && text.length > size) {
    const width = Math.max(1, Math.floor(size / 6))
    return (
      '全文分段抽样，不能作为完整计数依据\n' +
      Array.from({ length: 6 }, (_, i) => {
        const start = Math.floor(((text.length - width) * i) / 5)
        return text.slice(start, start + width)
      }).join('\n[…]\n')
    )
  }
  let offset = (a.start ?? 1) - 1
  if (a.line) {
    const lines = text.split('\n')
    if (a.line > lines.length) throw Error('行号超出范围')
    offset = lines.slice(0, a.line - 1).reduce((n, l) => n + l.length + 1, 0)
  }
  if (offset >= text.length) throw Error('超出可读范围')
  const end = offset + size
  return text.slice(offset, end) + (end < text.length ? '\n[未完，下次 start=' + (end + 1) + ']' : '')
}
function searchText(text: string, raw: unknown) {
  const { query, limit } = tools.search_file.parse(raw)
  const chunks: string[] = []
  const index: number[] = []
  const normalized = text.toLowerCase(),
    target = query.toLowerCase()
  // 先精确匹配编号等原词，再按分词检索短语。相邻窗口保留重叠区域。
  let start = normalized.indexOf(target)
  const exact = start >= 0
  if (exact) {
    while (start >= 0 && index.length < Math.min(12, limit ?? 4)) {
      const at = Math.max(0, start - 145)
      index.push(at)
      chunks.push(text.slice(at, start + query.length + 175))
      start = normalized.indexOf(target, start + query.length + 175)
    }
  } else {
    for (let i = 0; i < text.length; i += 390) {
      index.push(i)
      chunks.push(text.slice(i, i + 500))
    }
  }
  const scores = exact ? chunks.map(() => 1) : bm25(query, chunks)
  const hits = scores
    .map((score, i) => ({ score, i }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, Math.min(12, limit ?? 4))
    .map(({ i }) => ({ start: index[i] + 1, text: chunks[i] }))
  return { exact, hits }
}
function billResult(source: StatementSource, raw: unknown) {
  const { month = source.month, group = 'category' } = tools.summarize_bill.parse(raw)
  const range = month === 'all' ? '' : month
  const summary = statementSummary(
    source.statement,
    range,
    group === 'month' ? '按月' : '分类',
    group === 'transfer',
  )
  if (group !== 'merchant') return summary
  const sums = new Map<string, number>()
  for (const r of source.statement.rows) {
    if (
      r.pending ||
      (range && !r.occurredAt.startsWith(range + '-')) ||
      !['expense', 'refund'].includes(r.kind)
    )
      continue
    sums.set(r.merchant, (sums.get(r.merchant) ?? 0) + (r.kind === 'refund' ? -1 : 1) * r.amountFen)
  }
  return (
    summary +
    '\n商户净额前30（共' +
    sums.size +
    '家）\n' +
    [...sums]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([name, n]) => name + ' ' + (n / 100).toFixed(2))
      .join('\n')
  )
}
function execute(
  files: Resource[],
  request: AgentRequest,
  call: ToolCall,
  raw: unknown,
  whole: boolean,
) {
  const args = tools[call.name].parse(raw)
  if (!('file' in args)) return catalogue(files, true)
  const r = files[args.file - 1]
  if (!r) throw Error('目录中没有这个编号')
  if (call.name === 'read_image') {
    if (!r.image) throw Error('此附件不是图片')
    if (!request.images.some((i) => i.file === args.file)) {
      if (request.images.length >= 3) throw Error('一次最多查看三张图')
      request.images.push({ file: args.file, image: r.image })
    }
    return '图片 ' + args.file
  }
  if (r.image) throw Error('图片请用 read_image')
  switch (call.name) {
    case 'read_file':
      return readText(r.text, raw, whole)
    case 'search_file':
      return searchText(r.text, raw)
    case 'query_table':
      return tableResult(r.tables ?? [], tools.query_table.parse(raw))
    case 'aggregate_table':
      return tableResult(r.tables ?? [], tools.aggregate_table.parse(raw))
    case 'summarize_bill':
      if (r.bill) return billResult(r.bill, raw)
  }
  throw Error('附件不支持此工具')
}
function resources(
  source: AttachmentSource,
  session: Session,
  question: string,
  recipient: string,
  currentId?: string,
) {
  const current = filesFor(source)
  // 独立发送的附件只在明确跨文件操作时可见，禁止跨账号、跨对话或绕过本次收窄授权。
  const library = (session.library ?? []).filter(
    (c) => c.chat === session.chat && c.recipient === recipient && c.id !== currentId,
  )
  const named = library.filter((c) =>
    c.originals?.some((f) => question.toLowerCase().includes(f.name.toLowerCase())),
  )
  if (
    !named.length &&
    !/(?:两|多|几|各|所有|全部|这些|之前的|上面的)(?:份|个|张)?(?:文件|附件|表格|文档|图片|照片|账单|报告|材料|版本)|文件列表|附件列表|前一份|对比两份|比较两份|两张图|这两份|这几份/.test(
      question,
    )
  )
    return current
  for (const c of (named.length ? named : library).slice(-8)) {
    if (c.source.kind === 'statement' && !named.length && !/账单|流水|对账|消费|支出/.test(question))
      continue
    if (
      c.source.kind === 'statement' &&
      source.kind === 'statement' &&
      (!source.full || c.source.statement.fileText === source.statement.fileText)
    )
      continue
    if (
      c.source.kind === 'files' &&
      source.kind === 'files' &&
      c.source.files.some((f) => source.files.some((s) => s.name === f.name))
    )
      continue
    current.push(...filesFor(c.source))
  }
  return current
}
const maxRequests = 5
export async function askFileAgent(
  settings: Settings,
  session: Session,
  question: string,
  source: AttachmentSource,
  prior: AttachmentContext | undefined,
  recipient: string,
  trace: Trace,
) {
  if (source.kind === 'audio' && !prior) question = '请读取音频转写，回答用户说的问题或简要概括内容。'
  const files = resources(source, session, question, recipient, prior?.id)
  const whole =
    /(?:发送|提供|通读|逐字|完整阅读|完整读取|全文审阅|逐行审阅|全部原文|完整分析|全文翻译).{0,8}(?:全文|整表|全表|原文|文件|整份|整个)|全文翻译|通读全文/.test(
      question,
    )
  const history = prior ? attachmentHistory(prior, 1600) : ''
  const catalogueText = JSON.stringify(catalogue(files))
  const prompt = [
    '目录（按编号操作，超长目录可调用 list_files）',
    catalogueText.slice(0, 8000),
    whole ? '本轮允许需要时 whole=true' : '按需读取',
    history,
    '当前问题：' + question,
  ].join('\n')
  const available: FileTool[] = ['list_files']
  if (files.some((r) => r.text)) available.push('read_file', 'search_file')
  if (files.some((r) => r.tables?.length)) available.push('query_table', 'aggregate_table')
  if (files.some((r) => r.bill)) available.push('summarize_bill')
  if (files.some((r) => r.image)) available.push('read_image')
  const request: AgentRequest = {
    model: settings.model.trim(),
    prompt,
    available,
    results: [],
    images: [],
  }
  const events: NonNullable<Trace['fileTools']> = []
  trace.fileTools = events
  session.onFileTools?.(events)
  const tried = new Set<string>()
  let used = 0
  const check = async () => {
    session.signal?.throwIfAborted()
    if (recipient !== (await audienceFor(settings, session.relay, session.modelKey ?? '')))
      throw new FileDeliveryError('接收方已更换，已停止读取')
    session.signal?.throwIfAborted()
  }
  for (let i = 0; i < maxRequests; i++) {
    await check()
    if (i === maxRequests - 1 || request.results.length >= maxSteps || used >= 24000)
      request.available = []
    const show = showStep(session.onText)
    session.step?.(
      i === 0
        ? '正在选择文件工具'
        : events.at(-1)?.error
          ? '正在调整查询'
          : '已' + toolLabels[events.at(-1)!.name] + '，正在核对',
    )
    const step = agentRequest.parse(request)
    if (new TextEncoder().encode(JSON.stringify(step)).length > 2450000)
      throw new FileDeliveryError('附件结果过大，请缩小范围')
    let raw: string
    try {
      raw = session.relay
        ? await streamRelay({ ...session, onText: show }, { fileAgent: step })
        : await streamAgent(
            session.fetcher ?? fetch,
            trustedEndpoint(settings.endpoint),
            session.modelKey?.trim() ?? '',
            step,
            show,
            session.signal,
          )
    } catch (e) {
      session.signal?.throwIfAborted()
      if (e instanceof NetworkError && [400, 404, 413, 422].includes(e.status))
        throw new FileDeliveryError('模型未接受文件工具请求，请确认支持 Responses 或缩小范围')
      throw e
    }
    await check()
    const next = unpackStep(raw)
    if (next.answer) return next.answer
    if (!next.calls?.length || request.results.length + next.calls.length > maxSteps)
      throw new FileDeliveryError('已到文件工具调用上限，请缩小问题范围')
    if (raw.indexOf('\u001e') > 0) session.onText?.('')
    for (const call of next.calls) {
      session.signal?.throwIfAborted()
      if (
        !request.available.includes(call.name) ||
        request.results.some((t) => t.call_id === call.call_id)
      )
        throw new FileDeliveryError('工具请求无效，已停止')
      session.step?.(toolLabels[call.name])
      let output: string,
        file: number | undefined,
        error = false
      try {
        const args = JSON.parse(call.arguments)
        if (Number.isInteger(args?.file)) file = args.file
        const key = call.name + JSON.stringify(args)
        if (tried.has(key)) throw new FileDeliveryError('重复调用文件工具，已停止')
        tried.add(key)
        const data = execute(files, request, call, args, whole)
        output = typeof data === 'string' ? data : JSON.stringify(data)
        const budget =
          whole && call.name === 'read_file' && args.whole
            ? Math.min(250000, Math.max(0, 263000 - used))
            : Math.min(12000, Math.max(0, 32000 - used))
        if (output.length > budget) output = output.slice(0, budget) + '\n[结果截断，请缩小范围]'
      } catch (e) {
        if (e instanceof FileDeliveryError) throw e
        error = true
        output = e instanceof Error && e.name === 'Error' ? e.message : '参数无效，请检查工具定义'
      }
      used += output.length
      events.push({ name: call.name, file, chars: output.length, error })
      request.results.push({ ...call, output })
    }
  }
  throw new FileDeliveryError('达到工具调用上限')
}
