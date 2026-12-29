import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function notices() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const parts: string[] = []
  for (const [path, entry] of Object.entries(lock.packages) as [
    string,
    { dev?: boolean; version: string },
  ][]) {
    // PDF 阅读器用于 Node 的可选原生画布不参与浏览器或 APK 构建。
    if (!path || entry.dev || path.startsWith('node_modules/@napi-rs/canvas')) continue
    const name = readdirSync(path).find((n) => /^LICENSE(?:\..*)?$/i.test(n))
    if (!name) throw Error('缺少依赖许可文件 ' + path)
    parts.push(
      [
        path.split('node_modules/').pop() + ' ' + entry.version,
        readFileSync(join(path, name), 'utf8').trim(),
      ].join('\n\n'),
    )
  }
  parts.push('PDF.js CMaps\n\n' + readFileSync('node_modules/pdfjs-dist/cmaps/LICENSE', 'utf8').trim())
  writeFileSync('dist/THIRD-PARTY.txt', parts.join('\n\n-------------------------\n\n') + '\n')
}
