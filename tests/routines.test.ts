import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, emptyTrace, type Turn } from '../src/core/state'
import {
  adapt,
  choose,
  observeFeedback,
  undoRoutine,
  forgetRoutine,
  ruleMet,
} from '../src/core/routines'
function sample(id: string, question: string): Turn {
  return {
    id,
    question,
    topic: 'writing',
    answer: '简单写一条',
    at: 200,
    evidence: [],
    trace: emptyTrace(200),
  }
}
test('试用只在同场景生效，两次不同问题的正反馈才能转正；负反馈立即撤回', () => {
  const s = fresh()
  const r = adapt(s, 'writing', 'brief', 'origin', 100)
  assert.equal(choose(s, 'writing', '写周报').length, 1)
  assert.equal(choose(s, 'plan', '去旅行').length, 0)
  assert.equal(choose(s, 'writing', '写一篇详细的周报').length, 0)
  const q = sample('1', '写一封邀请函')
  q.trace.applied = [r.id]
  observeFeedback(s, q, 'ok')
  observeFeedback(s, q, 'ok')
  assert.equal(r.stage, 'trial')
  const q2 = sample('2', '写一段读后感')
  q2.trace.applied = [r.id]
  observeFeedback(s, q2, 'ok')
  assert.equal(r.stage, 'active')
  const bad = sample('3', '帮我改写文章')
  bad.trace.applied = [r.id]
  observeFeedback(s, bad, 'bad')
  assert.equal(r.stage, 'reverted')
  assert.equal(choose(s, 'writing', '改稿').length, 0)
})
test('新的同类要求取代旧版，撤销后恢复上一版，删除后不能复活', () => {
  const s = fresh()
  const a = adapt(s, 'writing', 'brief', '1', 10)
  const b = adapt(s, 'writing', 'detail', '2', 20)
  assert.deepEqual(
    choose(s, 'writing', '润色').map((h) => h.id),
    [b.id],
  )
  undoRoutine(s, b.id)
  assert.equal(choose(s, 'writing', '润色')[0].id, a.id)
  const c = adapt(s, 'writing', 'detail', '3', 30)
  forgetRoutine(s, a.id)
  undoRoutine(s, c.id)
  assert.equal(choose(s, 'writing', '润色').length, 0)
})
test('关闭学习不积累信号，回答不符合要求不能靠好评转正', () => {
  const s = fresh()
  const r = adapt(s, 'writing', 'steps', '1', 1)
  const q = sample('2', '如何开会')
  q.trace.applied = [r.id]
  assert.equal(ruleMet('steps', q), false)
  observeFeedback(s, q, 'ok')
  assert.equal(r.successes.length, 0)
  s.settings.evolve = false
  observeFeedback(s, sample('3', '你好'), 'brief')
  assert.equal(s.routines.length, 1)
  assert.deepEqual(choose(s, 'writing', '旅游'), [])
})
test('原始反馈不会变成可执行指令，未知策略被拒绝', () => {
  assert.throws(() => adapt(fresh(), 'chat', 'delete-files' as never, '1', 1))
})

test('对相似成功形式进行本地归纳，跨两个不同任务试用后转正，撤回后不重复自动学习', () => {
  const v = fresh()
  const add = (id: string, q: string) => {
    const t = sample(id, q)
    t.trace.method = 'model'
    t.answer = '1. 先检查行程\n2. 再整理随身物品'
    v.chats.push({ id, at: 1, turns: [t] })
    return t
  }
  const first = add('a', '周末怎么出游')
  observeFeedback(v, first, 'ok')
  observeFeedback(v, add('b', '周末怎么出游'), 'ok')
  assert.equal(v.routines.length, 0)
  observeFeedback(v, add('c', '出差清单怎么写'), 'ok')
  const plan = v.routines[0]
  assert.equal(plan.rule, 'steps')
  assert.equal(plan.stage, 'trial')
  assert.equal(plan.evidence.length, 2)
  assert.equal(plan.successes.length, 0)
  for (const k of ['d', 'e']) {
    const t = add(k, '收纳建议' + k)
    t.trace.applied = [plan.id]
    observeFeedback(v, t, 'ok')
  }
  assert.equal(plan.stage, 'active')
  undoRoutine(v, plan.id)
  observeFeedback(v, add('f', '出行安排'), 'ok')
  assert.equal(choose(v, 'writing', '撰写建议').length, 0)
})
