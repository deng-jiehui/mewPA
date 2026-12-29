import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { availableEncoder, installEncoder, LocalEncoder } from '../src/core/semantic'
import { hasSynsets, installSynsets } from '../src/core/synsets'

test('分批建立检索索引，最后一批完成前不能读到半成品', async () => {
  const words = new Uint8Array(readFileSync('public/words.bin'))
  const raw = new Uint8Array(readFileSync('public/synsets.txt'))
  let wordBatches = 0
  let synsetBatches = 0
  await installEncoder(words, async () => {
    wordBatches++
    assert.equal(availableEncoder(), undefined)
  })
  assert.ok(wordBatches > 1)
  const original = new LocalEncoder(words)
  const active = availableEncoder()!
  assert.equal(active.size, original.size)
  for (const term of ['单车 车篮 折叠伞', '风筝 纸鸢', '中文 向量 english']) {
    assert.deepEqual(active.encode(term), original.encode(term))
  }
  await installSynsets(raw, async () => {
    synsetBatches++
    assert.equal(hasSynsets(), false)
  })
  assert.ok(synsetBatches > 1)
  assert.ok(hasSynsets())
  await assert.rejects(
    installEncoder(words, async () => {
      throw Error('中断安装')
    }),
    /中断安装/,
  )
  assert.equal(availableEncoder(), active)
})
