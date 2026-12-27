import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { openVault } from '../src/core/vault'
import { learn } from '../src/core/memory'
test('多窗口并发写入串行化，失败事务不会覆盖旧数据', async () => {
  const dbName = crypto.randomUUID()
  const a = await openVault(dbName),
    b = await openVault(dbName)
  await Promise.all([
    a.change((v) => {
      learn(v, '我叫林岚', 12, 'chat')
    }),
    b.change((v) => {
      learn(v, '我住在成都', 13, 'manual')
    }),
  ])
  const snap = await a.load()
  assert.equal(snap.memories.length, 2)
  assert.equal(snap.revision, 2)
  await assert.rejects(
    b.change((v) => {
      v.memories = []
      throw Error('cancel')
    }),
  )
  assert.equal((await b.load()).memories.length, 2)
  await a.reset()
  assert.equal((await b.load()).memories.length, 0)
  a.close()
  b.close()
})
