/**
 * 从公开的 Model2Vec 静态向量按词裁剪成移动版。只读取校验过的词表和浮点张量，
 * 不下载或执行任何模型仓库脚本。完整来源、许可和复现步骤见 docs/encoder.md。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const root = process.argv[2]
if (!root) throw Error('请提供包含 vocab.txt 和 model.safetensors 的路径')
function load(file: string, sha: string) {
  const data = readFileSync(join(root, file))
  if (createHash('sha256').update(data).digest('hex') !== sha) throw Error(file + ' 校验未通过')
  return data
}
const vocab = load('vocab.txt', '090a91cb4ec3969e9dd3bf9f0fb4bd88006a857737f4144c64acc03ed13db53b')
  .toString('utf8')
  .trimEnd()
  .split('\n')
const weights = load(
  'model.safetensors',
  '14b5eb39cb4ce5666da8ad1f3dc6be4346e9b2d601c073302fa0a31bf7943397',
)
const offset = 8 + Number(weights.readBigUInt64LE())
const { embeddings: e } = JSON.parse(weights.toString('utf8', 8, offset))
const dim = 256
if (
  e.dtype !== 'F32' ||
  e.data_offsets[0] !== 0 ||
  e.shape[1] !== dim ||
  e.shape[0] !== vocab.length ||
  weights.length !== offset + vocab.length * dim * 4
)
  throw Error('张量形状异常')
const words = new Map<string, number>()
for (const [i, token] of vocab.entries()) {
  if (/^[\u3400-\u9fff]{1,9}$/.test(token)) words.set(token, i)
  if (i < 42000 && /^▁[a-z]{3,20}$/.test(token)) words.set(token.slice(1), i)
}
const head = Buffer.alloc(12)
head.write('MEWPA01\n')
head.writeUInt32LE(words.size, 8)
const chunks = [head]
for (const [word, index] of words) {
  const key = Buffer.from(word)
  const record = Buffer.alloc(1 + key.length + 4 + dim)
  record[0] = key.length
  key.copy(record, 1)
  const vector = Array.from({ length: dim }, (_, j) =>
    weights.readFloatLE(offset + 4 * (index * dim + j)),
  )
  const unit = Math.max(...vector.map(Math.abs)) / 127 || 1
  record.writeFloatLE(unit, 1 + key.length)
  for (let i = 0; i < dim; i++) record.writeInt8(Math.round(vector[i] / unit), 5 + key.length + i)
  chunks.push(record)
}
const compact = Buffer.concat(chunks)
writeFileSync('public/words.bin', compact)
console.log(words.size, compact.length, createHash('sha256').update(compact).digest('hex'))
