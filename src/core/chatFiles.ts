import { splitCSV } from '../ledger/bills'
import { parseStatement, type Statement } from '../ledger/statement'
import { bm25 } from './ranking'
import { fileChars } from './fileWire'

export const fileCount = 3
export const fileLimitBytes = 12 * 1024 * 1024
export const maxExtracted = fileChars
const budget = 15000
const textTypes =
  'txt md markdown csv tsv json jsonl log yaml yml xml ini srt py js ts tsx jsx java css sql cpp h c go rs sh'.split(
    ' ',
  )
const officeTypes = ['docx', 'xlsx', 'pptx']
const formats = ['pdf', ...officeTypes, ...textTypes]
export const fileAccept =
  formats.map((ext) => '.' + ext).join(',') +
  ',text/plain,text/csv,application/pdf,application/json,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation'
export const filePrompt = '请总结所附文件的主要内容，列出关键事实和需要注意的事项。'
export interface ChatFile {
  name: string
  format: string
  size: number
  text: string
  note?: string
  statement?: Statement
  excerptOnly?: boolean
}
export type ExtractedText = Pick<ChatFile, 'text' | 'note' | 'statement'>
export type FileExcerpt = { name: string; content: string; partial: boolean }
export function displaySize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1048576).toFixed(1) + ' MB'
}
function fileName(input: string) {
  return (input.split(/[\\/]/).at(-1) ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(-160)
}
// 明确凭据不交给模型，也不写入界面错误消息。
function credentials(text: string) {
  return /#(?:connect|pair)=|mew_[is]1_[\w-]{12,}|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:^|[^\w])(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[\w-]{24,}|bearer\s+[\w.~-]{12,})|(?:api[_-]?key|access[_-]?token|secret[_-]?key|password|密码|密钥)["']?\s*[:=]\s*["']?[^\s,;"']{5,}/iu.test(
    text,
  )
}
export function checkFiles(files: ChatFile[]) {
  if (!files.length || files.length > fileCount) throw Error('一次可选择 1 至 3 份文件。')
  for (const f of files) {
    if (
      !f.name ||
      f.name !== fileName(f.name) ||
      !formats.includes(f.format) ||
      !Number.isSafeInteger(f.size) ||
      f.size <= 0 ||
      f.size > fileLimitBytes
    )
      throw Error('文件无效，请重新选择。')
    if (!f.text.trim()) throw Error('文件没有可读取的文字。')
    if (f.text.length > maxExtracted) throw Error('文件文字过长，请拆分成每份 25 万字以内再选择。')
    if (credentials(f.text) || credentials(f.name))
      throw Error('文件可能含有密钥、密码或配对码，请移除后重新选择。')
  }
}
function decode(bytes: Uint8Array) {
  const bom =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : undefined
  let text = ''
  try {
    text = new TextDecoder(bom || 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      if (bom) throw Error()
      text = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    } catch {
      throw Error('无法识别文件编码，请另存为 UTF-8。')
    }
  }
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text) || /^(?:%PDF-|PK\x03\x04|MZ\x90)/.test(text))
    throw Error('这不是有效的文本文件，请检查文件格式。')
  return text
}
export async function readChatFile(file: File, signal?: AbortSignal): Promise<ChatFile> {
  signal?.throwIfAborted()
  const name = fileName(file.name)
  const format = name.split('.').at(-1)?.toLowerCase() || ''
  if (!file.size) throw Error('这个文件为空，请换一份文件。')
  if (file.size > fileLimitBytes) throw Error('每份文件最多 12 MB，请压缩或拆分后再选择。')
  if (!name.includes('.') || !formats.includes(format)) {
    if (/^(doc|xls|ppt)$/.test(format)) throw Error('请先把旧版 Office 文件另存为 DOCX、XLSX 或 PPTX。')
    throw Error('请选择 PDF、DOCX、XLSX、PPTX 或文本文件。照片和语音请用对应入口。')
  }
  const data = new Uint8Array(await file.arrayBuffer())
  signal?.throwIfAborted()
  if (data.length !== file.size) throw Error('文件未读取完整，请重新选择。')
  let result: ExtractedText
  if (format === 'pdf') {
    if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-'))
      throw Error('无法识别 PDF 文件。')
    const reader = await import('./pdfText')
    result = await reader.readPdf(data, signal)
  } else if (officeTypes.includes(format)) {
    const reader = await import('./officeText')
    signal?.throwIfAborted()
    result = reader.readOffice(data, format)
  } else result = { text: decode(data) }
  signal?.throwIfAborted()
  const value: ChatFile = {
    name,
    format,
    size: file.size,
    ...result,
    text: result.text
      .replace(/\r\n?/g, '\n')
      .replace(/\u0000/g, '')
      .trim(),
  }
  checkFiles([value])
  if (
    (format === 'csv' || format === 'tsv') &&
    /交易(?:创建)?时间/.test(value.text) &&
    value.text.includes('交易对方')
  ) {
    value.statement = parseStatement(splitCSV(value.text))
  }
  if (
    !value.statement &&
    ['csv', 'tsv', 'xlsx'].includes(format) &&
    (/(微信支付账单|支付宝交易明细|支付宝账单|微信支付交易明细)/.test(name) ||
      (/交易(?:创建)?时间/.test(value.text) &&
        value.text.includes('交易对方') &&
        /交易(?:单号|订单号)|收\/支/.test(value.text)))
  )
    throw Error('未找到可核对的账单明细')
  return value
}

// 普通文件默认全量。仅在明确要求时使用按问题检索的节选。
export function excerptRequested(files: ChatFile[], question: string) {
  return (
    files.some((f) => f.excerptOnly) ||
    /(?:仅|只)(?:用|发|发送|传|看|取|读|提供|上传|分析)?(?:相关|文件|原文|关键)?(?:节选|片段)|(?:不发|不要发|别发)(?:完整文件|全文|原文)/.test(
      question,
    )
  )
}
export function fileInput(files: ChatFile[], question: string) {
  if (excerptRequested(files, question)) return excerpts(files, question)
  checkFiles(files)
  return files.map((file) => ({ name: file.name, content: file.text, partial: false }))
}

// 短文档全量发送，余下的上下文均分给较大的文档。为问题和消息头保留空间。
export function fileBudgets(files: ChatFile[]) {
  const result = files.map(() => 0)
  const order = files.map((f, i) => ({ length: f.text.length, i })).sort((a, b) => a.length - b.length)
  let left = budget
  order.forEach(({ i, length }, p) => {
    const usable = Math.min(length, Math.floor(left / (order.length - p)))
    result[i] = usable
    left -= usable
  })
  return result
}
function selectText(text: string, question: string, limit: number) {
  if (text.length <= limit) return text
  const chunks: string[] = []
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + 850)
    if (end < text.length) {
      const split = text.lastIndexOf('\n', end - 1)
      if (split > i + 480) end = split + 1
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    chunks.push(text.slice(i, end))
    i = end
  }
  const ranks = question && question !== filePrompt ? bm25(question, chunks) : chunks.map(() => 0)
  const best = ranks
    .map((score, i) => ({ score, i }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
  const gap = '\n[…节选…]\n'
  const ids = new Set<number>()
  let remaining = limit
  function take(i: number) {
    if (!chunks[i] || ids.has(i)) return
    const cost = chunks[i].length + (ids.size ? gap.length : 0)
    if (cost > remaining) return
    ids.add(i)
    remaining -= cost
  }
  take(0)
  take(chunks.length - 1)
  for (const { i } of best.slice(0, Math.max(1, Math.floor(limit / 1450)))) take(i)
  // 其余片段按原文位置均匀采样，概括类问题不会只看到开头。
  const n = Math.max(1, Math.floor(limit / 850))
  for (let k = 1; k < n; k++) take(Math.floor((k * chunks.length) / n))
  for (const { i } of best) take(i)
  chunks.forEach((_, i) => take(i))
  const order = [...ids].sort((a, b) => a - b)
  return order.map((id, i) => (i > 0 && order[i - 1] !== id - 1 ? gap : '') + chunks[id]).join('')
}
export function excerpts(files: ChatFile[], question: string): FileExcerpt[] {
  checkFiles(files)
  const limits = fileBudgets(files)
  return files.map((file, i) => ({
    name: file.name,
    partial: file.text.length > limits[i],
    content: selectText(file.text, question.trim(), limits[i]),
  }))
}
