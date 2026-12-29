// 只读取个人对账工作簿的标准数据区。拒绝多表、宏、公式、外部实体和异常体积。
import { unzipSync } from 'fflate'

const children = (node: Document | Element, name: string) =>
  Array.from(node.getElementsByTagNameNS('*', name))
function xml(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('账单中包含不受支持的 XML 声明')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (children(doc, 'parsererror').length) throw new Error('Excel 文件损坏，请重新导出')
  return doc
}

function cellValue(cell: Element, strings: string[]) {
  if (children(cell, 'f').length) throw new Error('账单包含公式，请使用未经编辑的对账原件')
  const type = cell.getAttribute('t')
  if (type === 'inlineStr')
    return children(cell, 't')
      .map((v) => v.textContent)
      .join('')
  const value = children(cell, 'v')[0]?.textContent || ''
  if (type === 's') {
    if (!/^\d+$/.test(value) || !(Number(value) in strings)) throw new Error('账单存在无效的文本引用')
    return strings[Number(value)]
  }
  return type === 'e' ? '' : value
}

export function excelStamp(value: string) {
  if (!/^\d{5}(\.\d+)?$/.test(value)) return value
  const when = new Date(Math.round((Number(value) - 25569) * 86400) * 1000)
  return when.toISOString().slice(0, 19).replace('T', ' ')
}

export function readWorkbook(bytes: Uint8Array) {
  let sheets
  try {
    let compressedCount = 0,
      expanded = 0
    const selected = new Set()
    sheets = unzipSync(bytes, {
      filter(entry) {
        const name = entry.name
        if (++compressedCount > 250 || /vbaProject\.bin$/i.test(name)) throw new Error()
        if (!/^xl\/(?:worksheets\/sheet\d+|sharedStrings|workbook)\.xml$/.test(name)) return false
        expanded += entry.originalSize
        if (selected.has(name) || expanded > 18 * 1024 * 1024 || entry.originalSize > 14 * 1024 * 1024)
          throw new Error()
        selected.add(name)
        return true
      },
    })
  } catch {
    throw new Error('Excel 解析失败，请解压后选择原始账单，或缩短账单时段')
  }
  const names = Object.keys(sheets).filter((n) => n.startsWith('xl/worksheets/'))
  if (names.length !== 1) throw new Error('暂只支持单工作表的 XLSX，请选择原始对账明细')
  if (sheets['xl/workbook.xml']) {
    const mode = children(xml(sheets['xl/workbook.xml']), 'workbookPr')[0]?.getAttribute('date1904')
    if (mode === '1' || mode === 'true') throw new Error('请将 1904 日期格式工作簿导出为 CSV')
  }
  const strings = sheets['xl/sharedStrings.xml']
    ? Array.from(children(xml(sheets['xl/sharedStrings.xml']), 'si'), (si) =>
        children(si, 't')
          .map((t) => t.textContent)
          .join(''),
      )
    : []
  const rows = children(xml(sheets[names[0]]), 'row')
  if (rows.length > 30200) throw new Error('单次最多导入三万行，请缩短账单时段')
  const data = []
  let timeIndex = -1
  for (const row of rows) {
    const cells: string[] = []
    for (const cell of children(row, 'c')) {
      const label = cell.getAttribute('r')?.match(/^([A-Z]+)\d+$/)?.[1]
      const index = label
        ? [...label].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
        : cells.length
      if (index > 95 || cells[index] !== undefined) throw new Error('账单中包含异常列')
      const value = cellValue(cell, strings).trim()
      if (value === '交易时间' || value === '交易创建时间') timeIndex = index
      cells[index] = index === timeIndex ? excelStamp(value) : value
    }
    if (cells.some(Boolean)) data.push({ line: Number(row.getAttribute('r')) || data.length + 1, cells })
  }
  return data
}
