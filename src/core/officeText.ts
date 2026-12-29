import { parseStatement, type Statement } from '../ledger/statement'
import { excelStamp } from '../ledger/workbook'
import { unzipSync } from 'fflate'
import { maxExtracted, type ExtractedText } from './chatFiles'

const nodes = (parent: Document | Element, name: string) =>
  Array.from(parent.getElementsByTagNameNS('*', name))
const yes = (s: string | null) => !!s && ['true', '1', 'on'].includes(s.toLowerCase())
const no = (s: string | null) => !!s && ['false', '0', 'off'].includes(s.toLowerCase())
function archive(bytes: Uint8Array) {
  let count = 0,
    size = 0
  const picked = new Set<string>()
  try {
    const list = unzipSync(bytes, {
      filter: (entry) => {
        const name = entry.name
        if (++count > 1800 || /(?:^|\/)(?:vbaProject\.bin|\.\.)(?:\/|$)|\\|^\/|[\x00-\x1f]/i.test(name))
          throw Error()
        // 只解包文档正文、表格和演示文稿的必要部件。图片、嵌入文件和外部地址均不解析。
        if (
          !/^(?:word\/document|xl\/(?:workbook|sharedStrings|worksheets\/sheet\d+)|ppt\/(?:presentation|slides\/slide\d+))\.xml$|^(?:xl\/_rels\/workbook|ppt\/_rels\/presentation)\.xml\.rels$/.test(
            name,
          )
        )
          return false
        size += entry.originalSize
        if (
          picked.has(name) ||
          entry.originalSize > 6 * 1024 * 1024 ||
          size > 16 * 1024 * 1024 ||
          ![0, 8].includes(entry.compression)
        )
          throw Error()
        picked.add(name)
        return true
      },
    })
    if (!picked.size || Object.values(list).reduce((n, a) => n + a.length, 0) !== size) throw Error()
    return list
  } catch {
    throw Error('无法读取此 Office 文件。请检查格式，移除加密或宏，或缩小文件后重试。')
  }
}
function xml(bytes: Uint8Array | undefined) {
  if (!bytes) throw Error('文档不完整，请重新导出。')
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (/<!DOCTYPE|<!ENTITY/i.test(s) || s.split('<', 160001).length > 160000) throw Error()
    const doc = new DOMParser().parseFromString(s, 'application/xml')
    if (!doc.documentElement || nodes(doc, 'parsererror').length) throw Error()
    return doc
  } catch {
    throw Error('无法读取文档结构，请检查文件或另存为文本。')
  }
}
type Parts = ReturnType<typeof archive>
function refs(parts: Parts, kind: 'xl' | 'ppt') {
  const sheet = kind === 'xl'
  const base = sheet ? 'workbook' : 'presentation'
  const main = parts[kind + '/' + base + '.xml']
  const rel = parts[kind + '/_rels/' + base + '.xml.rels']
  const sibling = sheet ? 'worksheets/sheet' : 'slides/slide'
  const natural = Object.keys(parts)
    .filter((name) => name.startsWith(kind + '/' + sibling))
    .sort((a, b) => parseInt(a.match(/\d+/)![0]) - parseInt(b.match(/\d+/)![0]))
  if (!main && !sheet) return natural.map((path, i) => ({ path, label: String(i + 1) }))
  const available = new Set(natural)
  const used = new Set<string>()
  const head = xml(main)
  const paths = new Map<string, string>()
  for (const r of nodes(xml(rel), 'Relationship')) {
    if (r.getAttribute('TargetMode') === 'External') continue
    const target = r.getAttribute('Target') || ''
    const path = target.startsWith('/') ? target.slice(1) : kind + '/' + target.replace(/^\.\//, '')
    if (available.has(path)) {
      const id = r.getAttribute('Id')
      if (!id || paths.has(id)) throw Error('文档引用重复或异常，请重新导出。')
      paths.set(id, path)
    }
  }
  const result: { path: string; label: string }[] = []
  for (const [i, item] of nodes(head, sheet ? 'sheet' : 'sldId').entries()) {
    if (sheet && item.getAttribute('state') && item.getAttribute('state') !== 'visible') continue
    const id =
      item.getAttribute('r:id') ||
      item.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
      ''
    const path = paths.get(id)
    if (!path) {
      throw Error(sheet ? '可见工作表缺失或格式不受支持，请重新导出。' : '无法核对幻灯片顺序。')
    }
    if (used.has(path)) throw Error('文档部件重复引用，请重新导出。')
    used.add(path)
    result.push({ path, label: (sheet ? item.getAttribute('name') : null) || String(i + 1) })
  }
  return result
}
function paragraphs(doc: Document) {
  const lines: string[] = []
  const root = doc.documentElement
  if (!['sld', 'document'].includes(root.localName)) throw Error('Office 文档内容与扩展名不一致。')
  function visit(el: Element, depth: number) {
    if (depth > 100) throw Error('文档结构过深，请另存为文本。')
    const tag = el.localName
    if (
      [
        'del',
        'delText',
        'moveFrom',
        'instrText',
        'comment',
        'rPr',
        'pPr',
        'Fallback',
        'extLst',
        'notes',
      ].includes(tag)
    )
      return
    if (
      tag === 'r' &&
      (nodes(el, 'vanish').some((p) => !no(p.getAttribute('w:val'))) || nodes(el, 'webHidden').length)
    )
      return
    if (tag === 'sp' && nodes(el, 'cNvPr').some((p) => yes(p.getAttribute('hidden')))) return
    if (tag === 't') {
      lines.push(el.textContent ?? '')
      return
    }
    if (tag === 'tab') {
      lines.push('\t')
      return
    }
    if (tag === 'br' || tag === 'cr') {
      lines.push('\n')
      return
    }
    for (let child = el.firstChild; child; child = child.nextSibling)
      if (child.nodeType === 1) visit(child as Element, depth + 1)
    if (tag === 'p' || tag === 'tr') lines.push('\n')
    else if (tag === 'tc') {
      if (lines.at(-1) === '\n') lines.pop()
      lines.push('\t')
    }
  }
  visit(root, 0)
  return lines
    .join('')
    .replace(/\t+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
function stringValue(e: Element) {
  return nodes(e, 't')
    .filter((t) => t.parentNode?.nodeName.split(':').at(-1) !== 'rPh')
    .map((t) => t.textContent || '')
    .join('')
}
// 用带引号的制表符分隔格式保留多行备注、对账单号中的制表符及空列。
function cellText(value: string) {
  return /[\t\n\r"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
}

function excel(parts: Parts): ExtractedText {
  let statement: Statement | undefined
  const strings = parts['xl/sharedStrings.xml']
    ? nodes(xml(parts['xl/sharedStrings.xml']), 'si').map(stringValue)
    : []
  const lines: string[] = []
  let used = 0,
    formulas = false
  for (const sheet of refs(parts, 'xl')) {
    const page = xml(parts[sheet.path])
    const visible: string[][] = []
    const hidden = new Set<number>()
    for (const col of nodes(page, 'col')) {
      if (!yes(col.getAttribute('hidden'))) continue
      const start = Number(col.getAttribute('min')),
        end = Number(col.getAttribute('max'))
      if (!Number.isInteger(start) || start < 1 || !Number.isInteger(end) || end < start)
        throw Error('工作表列定义异常。')
      for (let i = start; i <= Math.min(end, 256); i++) hidden.add(i - 1)
    }
    let named = false
    for (const row of nodes(page, 'row')) {
      if (yes(row.getAttribute('hidden'))) continue
      const cells: string[] = []
      let next = 0
      for (const cell of nodes(row, 'c')) {
        const label = cell.getAttribute('r')?.match(/^([A-Z]{1,3})\d+$/)?.[1]
        const at = label ? [...label].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : next
        next = at + 1
        if (at > 255) throw Error('工作表列数过多，请先保留需要分析的列。')
        if (hidden.has(at)) continue
        const type = cell.getAttribute('t')
        const val = nodes(cell, 'v')[0]?.textContent || ''
        if (nodes(cell, 'f').length) formulas = true
        if (type === 's' && (!/^\d+$/.test(val) || !(Number(val) in strings)))
          throw Error('表格文字引用无效，请重新导出。')
        const value =
          type === 'inlineStr'
            ? stringValue(cell)
            : type === 's'
              ? strings[Number(val)]
              : type === 'b'
                ? val === '1'
                  ? 'TRUE'
                  : 'FALSE'
                : val
        if (!value) continue
        used += value.length
        if (used > maxExtracted) throw Error('表格过长，请拆分后再试。')
        cells[at] = value
      }
      if (cells.length) {
        if (!named) {
          lines.push('【工作表 · ' + sheet.label + '】')
          named = true
        }
        lines.push(cells.map(cellText).join('\t'))
        visible.push(cells)
      }
    }
    const start = visible
      .slice(0, 120)
      .findIndex(
        (cols) =>
          cols.some((value) => /^(交易时间|交易创建时间)$/.test(value?.trim())) &&
          cols.some((value) => value?.trim() === '交易对方'),
      )
    if (start >= 0) {
      const dateIndex = visible[start].findIndex((v) => /^(交易时间|交易创建时间)$/.test(v?.trim()))
      if (yes(nodes(xml(parts['xl/workbook.xml']), 'workbookPr')[0]?.getAttribute('date1904') ?? null))
        throw Error('请用 CSV 格式的账单')
      const parsed = parseStatement(
        visible.map((cells, i) => {
          if (i > start && cells[dateIndex]) cells[dateIndex] = excelStamp(cells[dateIndex].trim())
          return { line: i + 1, cells }
        }),
      )
      if (parsed && statement) throw Error('请单独选择一张账单表')
      if (parsed) statement = parsed
    }
  }
  return {
    ...(statement ? { statement } : {}),
    text: lines.join('\n'),
    note:
      '只提取可见单元格的存储值，日期和数字格式可能与原表不同。' +
      (formulas ? '公式仅读取已有结果。' : ''),
  }
}
export function readOffice(bytes: Uint8Array, format: string): ExtractedText {
  const parts = archive(bytes)
  if (format === 'docx') return { text: paragraphs(xml(parts['word/document.xml'])) }
  if (format === 'xlsx') return excel(parts)
  const lines: string[] = []
  for (const meta of refs(parts, 'ppt')) {
    const slide = xml(parts[meta.path])
    if (no(slide.documentElement.getAttribute('show'))) continue
    const text = paragraphs(slide)
    if (text) lines.push('【幻灯片 ' + meta.label + '】\n' + text)
  }
  return { text: lines.join('\n\n'), note: '仅提取可见幻灯片中的文字，不含图片和演讲者备注。' }
}
