import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// 来源与许可固定在同一上游版本。词组只参与本地匹配，原始文本绝不做同义替换。
const revision = '406bf83b3c507a3d1f26e88252d5d66893fd36bf'
const src = process.argv[2]
if (!src) throw Error('请传入包含 wn-data-cmn.tab 和 LICENSE 的 cow 目录')
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
function read(name: string, hash: string) {
  const bytes = readFileSync(join(src, name))
  if (sha(bytes) !== hash) throw Error('原始文件与固定版本不符')
  return bytes.toString('utf8')
}
const raw = read('wn-data-cmn.tab', '379fd2e41d3e1395f9f27cf23a39c6181849ffb4020c14a07ed2a4d4dd651122')
const license = read('LICENSE', '81a3cb1f97e120581d67c71424f2de5dd96325d951f991e8a092147a2a4b2321')
const items = new Map<string, Set<string>>()
for (const line of raw.split(/\r?\n/)) {
  const [id, tag, rawWord] = line.split('\t')
  if (tag !== 'cmn:lemma' || !rawWord) continue
  const word = rawWord.normalize('NFKC').trim()
  if (!/^[\u3400-\u9fff]{2,8}$/u.test(word)) continue
  const set = items.get(id) ?? new Set<string>()
  set.add(word)
  items.set(id, set)
}
const rows = Array.from(
  new Set(
    [...items.values()].filter((s) => s.size >= 2 && s.size <= 8).map((s) => [...s].sort().join('\t')),
  ),
).sort()
const notice = license
  .trim()
  .split(/\r?\n/)
  .map((line) => line.trimEnd())
  .join('\n')
const result =
  'Chinese Open Wordnet · mobile subset for mewPA\nhttps://github.com/omwn/omw-data/tree/' +
  revision +
  '/wns/cow\nFiltered multi-character lemmas grouped by original synset. Normalized and deduplicated.\n\n' +
  notice +
  '\n\n-- COW-SYNSETS-1 --\n' +
  rows.join('\n') +
  '\n'
writeFileSync('public/synsets.txt', result, 'utf8')
console.log(rows.length, Buffer.byteLength(result), sha(result))
