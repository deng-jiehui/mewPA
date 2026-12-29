// 分词可能把两个近义表达切到完全不同的词界。最后检查尚未覆盖的汉字线索，
// 仅当多个罕见线索在唯一候选中共同出现时补一条，弱匹配不扩展为新的检索指令。
const particles =
  /[的了我是什么和与及是因为先后这那有在从到哪里那里说见看依次才你给中个儿些们再上下一二三四五六七八九十点要按只写成向时请用不把还谁放出没并于来着吧啊呀呢吗]/
export function coverageGap(rows: { q: string; a: string }[], question: string, seen: string) {
  if (rows.length < 20) return
  const tokens = [
    ...new Set(
      [...question.slice(0, 240)].filter(
        (ch) => /[\u3400-\u9fff]/.test(ch) && !particles.test(ch) && !seen.includes(ch),
      ),
    ),
  ]
  if (tokens.length < 2) return
  const limit = Math.floor(rows.length * 0.05)
  const support = new Map<number, string[]>()
  for (const ch of tokens.slice(0, 48)) {
    const matches: number[] = []
    for (const [i, row] of rows.entries()) {
      if (row.q.includes(ch) || row.a.includes(ch)) matches.push(i)
      if (matches.length > limit) break
    }
    if (matches.length > limit) continue
    for (const idx of matches) {
      const chars = support.get(idx) ?? []
      chars.push(ch)
      support.set(idx, chars)
    }
  }
  const hits = [...support.entries()]
    .filter(([, chars]) => chars.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
  if (!hits.length || hits[1]?.[1].length === hits[0][1].length) return
  const [idx, chars] = hits[0]
  // 只命中一个连续二字词时，已有关键词检索覆盖它，避免重复补充。
  if (chars.length === 2) {
    const word = chars.join('')
    if (question.includes(word) && (rows[idx].q.includes(word) || rows[idx].a.includes(word))) return
  }
  return idx
}
