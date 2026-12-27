import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LocalEncoder, similar, installEncoder, availableEncoder } from '../src/core/semantic.ts'
import { learn, rankMemories, forget } from '../src/core/memory.ts'
import { fresh } from '../src/core/state'

test('语义表必须完整且匹配版本', () => {
  assert.throws(() => new LocalEncoder(new Uint8Array(20)))
  assert.throws(() => new LocalEncoder(readFileSync('public/words.bin').subarray(0, 400)))
})
test('无需网络在设备上做语义相似度，空词和未知词不触发匹配', async () => {
  const raw = readFileSync('public/words.bin')
  await installEncoder(new Uint8Array(raw))
  const encoder = availableEncoder()!
  assert.ok(encoder.size > 15000)
  assert.ok(
    similar(encoder.encode('医生'), encoder.encode('医院')) >
      similar(encoder.encode('医生'), encoder.encode('篮球')),
  )
  assert.equal(similar(encoder.encode('🙂'), encoder.encode('猫咪')), 0)
  const malformed = new Uint8Array(raw)
  malformed[300] ^= 1
  await assert.rejects(installEncoder(malformed))
})
test('混合召回区分近义和无关内容，删除后不再可取', async () => {
  await installEncoder(new Uint8Array(readFileSync('public/words.bin')))
  const v = fresh()
  const m = learn(v, '我养了一只猫', 10, 'manual')
  learn(v, '我在学编程', 20, 'manual')
  assert.equal(rankMemories(v, '猫咪', 30)[0]?.id, m.id)
  assert.ok(!rankMemories(v, '咖啡烘焙', 30).some((t) => t.id === m.id))
  forget(v, m.id)
  assert.ok(!rankMemories(v, '猫咪', 40).some((t) => t.id === m.id))
})
