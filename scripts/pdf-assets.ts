import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'

// 将 PDF 阅读器自带的中文等字符映射表整合为一个静态资源，离线也可读取。
const dir = join('node_modules', 'pdfjs-dist', 'cmaps')
const files = readdirSync(dir)
  .filter((n) => n.endsWith('.bcmap'))
  .sort()
if (!files.includes('UniGB-UCS2-H.bcmap')) throw Error('PDF 中文字表不完整')
const parts = Object.fromEntries(files.map((n) => [n, readFileSync(join(dir, n))]))
writeFileSync('public/pdf-cmaps.bin', zipSync(parts, { level: 0, mtime: new Date(2000, 0, 1) }))
