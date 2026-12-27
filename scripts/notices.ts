import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function notices() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const parts: string[] = []
  for (const [path, entry] of Object.entries(lock.packages) as [
    string,
    { dev?: boolean; version: string },
  ][]) {
    if (!path || entry.dev) continue
    const name = readdirSync(path).find((n) => /^LICENSE(?:\..*)?$/i.test(n))
    if (!name) throw Error('缺少依赖许可文件 ' + path)
    parts.push(
      [
        path.split('node_modules/').pop() + ' ' + entry.version,
        readFileSync(join(path, name), 'utf8').trim(),
      ].join('\n\n'),
    )
  }
  writeFileSync('dist/THIRD-PARTY.txt', parts.join('\n\n-------------------------\n\n') + '\n')
}
