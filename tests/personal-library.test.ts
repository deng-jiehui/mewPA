import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fresh } from '../src/core/state'
import { learn } from '../src/core/memory'
import { adapt, habits } from '../src/core/routines'
import { Memories, libraryItems } from '../src/ui/Personal'

function data() {
  const v = fresh()
  learn(v, '我喜欢桂花茶', 30, 'manual', { type: 'preference' })
  const pinned = learn(v, '我住在杭州', 10, 'manual', { type: 'profile', pinned: true })
  const old = adapt(v, 'chat', 'brief', 'manual', 5)
  const rule = adapt(v, 'chat', 'detail', 'manual', 55)
  learn(v, '周六去图书馆', 2, 'manual', { type: 'goal', until: 80 })
  return { v, pinned, old, rule }
}
test('个人信息、偏好和回答方式在同一页，保留置顶、到期和规则回退语义', () => {
  const { v, pinned, old, rule } = data()
  const before = JSON.stringify(v)
  const items = libraryItems(v, 'all', '', [], 100)
  assert.equal(items.length, 3)
  assert.equal(items[0].id, pinned.id)
  assert.equal(items[1].id, rule.id)
  assert.equal(libraryItems(v, 'preference', '', [], 100).length, 2)
  assert.equal(libraryItems(v, 'preference', '桂花', [], 100).length, 1)
  assert.equal(libraryItems(v, 'all', habits.detail.label, [], 100)[0].id, rule.id)
  assert.equal(libraryItems(v, 'history', '', [], 100)[0].id, old.id)
  assert.equal(libraryItems(v, 'expired', '', [], 100).length, 1)
  assert.equal(JSON.stringify(v), before)
})
test('统一列表保留两项独立授权和一个新增入口', () => {
  const { v } = data()
  const html = renderToStaticMarkup(
    createElement(Memories, { v, change: async () => true, toast: () => {} }),
  )
  assert.match(html, /记忆与偏好/)
  assert.match(html, /我喜欢桂花茶/)
  assert.ok(html.includes(habits.detail.label))
  assert.ok(!html.includes(habits.brief.label))
  assert.match(html, /长期记忆/)
  assert.match(html, /从反馈中学习/)
  assert.equal((html.match(/aria-label="新增记忆或偏好"/g) ?? []).length, 1)
})
