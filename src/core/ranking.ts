// 中文保留双字和三字片段，英文按词检索，避免依赖特定浏览器的分词词典。
const stop = new Set(
  '我的 关于 请问 请帮 帮我 这个 什么 如何 怎么 哪个 哪些 当前 今天 一个 可以 时候 现在 最近 需要 有什么 以及 this what why the how and for of is with where'.split(
    ' ',
  ),
)
export function terms(s: string) {
  const clean = s.normalize('NFKC').toLowerCase().slice(0, 6000)
  const result: string[] = []
  for (const [run] of clean.matchAll(/[\u3400-\u9fff]+|[a-z0-9][a-z0-9_+#.-]*/g)) {
    if (/^[\u3400-\u9fff]/.test(run)) {
      for (let k = 2; k <= 3; k++)
        for (let i = 0; i + k <= run.length; i++) {
          const token = run.slice(i, i + k)
          if (!stop.has(token)) result.push(token)
        }
    } else {
      const token = run.replace(/[.-]+$/g, '')
      if (token.length > 1 && !stop.has(token)) result.push(token)
    }
  }
  return result
}
export function similarity(a: Set<string>, b: Set<string>) {
  let common = 0
  for (const word of a) if (b.has(word)) common++
  return common / Math.sqrt(Math.max(a.size * b.size, 1))
}
export function bm25(query: string, docs: string[]): number[] {
  const wanted = new Set(terms(query))
  if (!wanted.size || !docs.length) return docs.map(() => 0)
  const all = docs.map(terms)
  const avg = Math.max(1, all.reduce((a, d) => a + d.length, 0) / docs.length)
  const df = new Map<string, number>()
  const corpus = all.map((words) => {
    const tf = new Map<string, number>()
    for (const w of words) if (wanted.has(w)) tf.set(w, (tf.get(w) || 0) + 1)
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1)
    return tf
  })
  return corpus.map((tf, i) => {
    let sum = 0
    for (const [w, n] of tf) {
      const count = df.get(w)!
      const idf = Math.log(1 + (docs.length - count + 0.5) / (count + 0.5))
      sum += (idf * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * all[i].length) / avg))
    }
    return sum
  })
}

// 融合量纲不同的排序。没有命中的文档不能凭时间新鲜度挤入结果。
export function fuse(size: number, lists: { scores: number[]; weight: number }[], k = 20) {
  const scores = Array<number>(size).fill(0)
  for (const { scores: list, weight } of lists) {
    const hits = list
      .map((s, i) => ({ s, i }))
      .filter((z) => z.s > 0)
      .sort((a, b) => b.s - a.s)
    let rank = 0
    for (const [i, row] of hits.entries()) {
      if (i && row.s !== hits[i - 1].s) rank = i
      scores[row.i] += weight / (k + rank + 1)
    }
  }
  return scores
}
