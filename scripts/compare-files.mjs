// 从已保存的评测结果离线复核；不发送网络请求，不混用不同模型和题目。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const [before, after, dest] = process.argv.slice(2)
if (!before || !after || !dest) throw Error('参数为旧版结果目录、新版结果目录、输出目录')
const load = (root, name) => JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'))
const items = []
let model
for (const part of ['main', 'extra']) {
  const a = load(before, part),
    b = load(after, part)
  model ??= a.model
  assert.equal(a.model, model)
  assert.equal(b.model, model)
  assert.equal(a.variant, 'old')
  assert.equal(b.variant, 'new')
  assert.equal(a.rows.length, b.rows.length)
  assert.ok(a.rows.length > 0)
  for (const set of [a, b]) {
    assert.equal(
      set.requests,
      set.rows.reduce((n, x) => n + x.calls.length, 0),
    )
    for (const r of set.rows) {
      assert.equal(typeof r.correct, 'boolean')
      assert.ok(
        r.calls.every((c) => c.http === 200 && Number.isInteger(c.input) && Number.isInteger(c.output)),
      )
      for (const k of ['input', 'output', 'cached', 'bytes'])
        assert.equal(
          r[k],
          r.calls.reduce((n, c) => n + c[k], 0),
        )
    }
  }
  function simplify(r) {
    return {
      answer: r.answer,
      correct: r.correct,
      requests: r.calls.length,
      input: r.input,
      cached: r.cached,
      output: r.output,
      total: r.input + r.output,
      ms: r.ms,
      tools: r.tools?.map((t) => t.name) ?? [],
    }
  }
  for (const [i, x] of a.rows.entries()) {
    const y = b.rows[i]
    for (const k of ['id', 'kind', 'question', 'expected']) assert.equal(x[k], y[k])
    const { id, kind, question, expected } = x
    items.push({ part, id, kind, question, expected, old: simplify(x), new: simplify(y) })
  }
}
function stats(rows, key) {
  const sum = (k) => rows.reduce((n, r) => n + Number(r[key][k]), 0)
  const times = rows.map((r) => r[key].ms).sort((a, b) => a - b)
  return {
    cases: rows.length,
    correct: sum('correct'),
    requests: sum('requests'),
    input: sum('input'),
    output: sum('output'),
    total: sum('total'),
    cached: sum('cached'),
    uncached: sum('input') - sum('cached'),
    medianMs: (times[Math.floor(times.length / 2)] + times[Math.floor((times.length - 1) / 2)]) / 2,
  }
}
const summary = { old: stats(items, 'old'), new: stats(items, 'new') }
const row = (a) => a.map((c) => '"' + String(c).replaceAll('"', '""') + '"').join(',')
const columns = ['判定', '实际回答', '请求次数', '输入', '其中缓存', '输出', '总计', '用时毫秒']
const fields = (t) => [
  t.correct ? '正确' : '未通过',
  t.answer,
  t.requests,
  t.input,
  t.cached,
  t.output,
  t.total,
  t.ms,
]
const csv = [
  row([
    '题组',
    '编号',
    '资料',
    '问题',
    '预期',
    ...columns.map((c) => '旧版' + c),
    ...columns.map((c) => '新版' + c),
    '新版工具',
  ]),
  ...items.map((t) =>
    row([
      t.part,
      t.id,
      t.kind,
      t.question,
      t.expected,
      ...fields(t.old),
      ...fields(t.new),
      t.new.tools.join(' / '),
    ]),
  ),
]
mkdirSync(dest, { recursive: true })
writeFileSync(join(dest, '逐题对照.csv'), '\uFEFF' + csv.join('\r\n') + '\r\n')
writeFileSync(join(dest, 'files-1.9.json'), JSON.stringify({ model, summary, items }, null, 2) + '\n')
console.log(JSON.stringify(summary))
