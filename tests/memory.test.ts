import test from 'node:test'
import assert from 'node:assert/strict'
import {
  detectNote,
  learn,
  rankMemories,
  current,
  forget,
  rollback,
  blocked,
  timeline,
  links,
} from '../src/core/memory'
import { fresh } from '../src/core/state'

const now = new Date('2026-12-01T10:00:00+08:00').getTime()
test('显式保存和被动建议区分，敏感信息和否定要求不写入', () => {
  assert.equal(detectNote('帮我记住，我喜欢美式咖啡')?.explicit, true)
  assert.equal(detectNote('我住在上海。')?.explicit, false)
  for (const s of [
    '不要记住我的电话',
    '我喜欢什么？',
    '我住在哪里',
    '记住银行卡 6222021234567890010',
    '记住我的验证码 226789',
    '记住 password: secret',
    '今天去上海玩了',
  ])
    assert.equal(detectNote(s), null, s)
  assert.equal(blocked('我的 API key 是 sk-abcde123456789'), true)
})
test('更新城市后当前回答不混用旧值，同时支持按时间回顾、撤销与彻底遗忘', () => {
  const state = fresh()
  const old = learn(state, '我住在上海', now, 'chat')
  const next = learn(state, '我现在住在杭州', now + 10, 'manual')
  assert.equal(current(state, now + 12).length, 1)
  assert.equal(rankMemories(state, '我住在哪个城市', now + 12)[0].id, next.id)
  assert.equal(rankMemories(state, '我住在哪个城市', now + 1)[0].id, old.id)
  assert.equal(timeline(state, next.id).length, 2)
  rollback(state, next.id, now + 15)
  assert.equal(current(state, now + 16)[0].text, old.text)
  forget(state, old.id)
  assert.equal(state.memories.length, 0)
})
test('不同主题独立，不因单个词误召回，显式停用和有效期立即生效', () => {
  const state = fresh()
  learn(state, '我喜欢茉莉花茶', now, 'manual')
  learn(state, '我喜欢极简主义', now, 'manual')
  const short = learn(state, '出差代号是桔梗', now, 'manual', { until: now + 10 })
  assert.equal(current(state, now).length, 3)
  assert.equal(rankMemories(state, '出差用的代号', now + 1)[0].id, short.id)
  assert.equal(rankMemories(state, '出差用的代号', now + 11).length, 0)
  assert.equal(rankMemories(state, '如何给小猫梳毛', now + 1).length, 0)
  state.settings.memory = false
  assert.deepEqual(rankMemories(state, '茉莉花茶', now + 1), [])
})
test('关联召回仅连接具体主题，重复写入不会创建多条事实', () => {
  const state = fresh()
  const a = learn(state, '海盐项目计划在周日完成', now, 'manual')
  const b = learn(state, '海盐项目的颜色是青绿', now, 'manual')
  assert.equal(learn(state, '海盐项目的颜色是青绿。', now + 1, 'manual').id, b.id)
  assert.ok(links(state, a.id, now + 2).some((note) => note.id === b.id))
  assert.ok(rankMemories(state, '海盐项目什么时候完成', now + 10).some((note) => note.id === a.id))
})
