import { uid, type Turn, type Habit, type Topic, type Routine, type Vault } from './state'

export const topics: Record<Topic, string> = {
  chat: '日常问答',
  writing: '写作',
  research: '联网搜索',
  plan: '计划安排',
}
export const habits: Record<Habit, { label: string; group: string; guide: string }> = {
  brief: { label: '回答再短些', group: 'length', guide: '先给结论，优先用 180 字以内的短答。' },
  detail: { label: '多讲些细节', group: 'length', guide: '解释原因与限制，再给一个实用的例子。' },
  steps: { label: '分步骤说明', group: 'layout', guide: '将可执行内容拆成有编号的步骤。' },
  sources: { label: '多源交叉核对', group: 'coverage', guide: '先核对多个独立来源，有差异时说明。' },
  official: { label: '优先官方来源', group: 'authority', guide: '优先采用相关的官方或原始出版材料。' },
}
export function topicFor(s: string): Topic {
  if (/写|改写|润色|邮件|措辞|文案|翻译|\b(write|draft|rewrite)\b/i.test(s)) return 'writing'
  if (/规划|打算|计划|旅行|安排|行程|清单|\bplan\b/i.test(s)) return 'plan'
  return 'chat'
}
export const supports = (topic: Topic, rule: Habit) =>
  topic === 'research' || !['sources', 'official'].includes(rule)
export function adapt(state: Vault, topic: Topic, rule: Habit, origin: string, now: number) {
  if (
    !state.settings.evolve ||
    !Object.hasOwn(habits, rule) ||
    !Object.hasOwn(topics, topic) ||
    !supports(topic, rule)
  )
    throw Error('当前无法启用此习惯')
  const prev = state.routines.find(
    (r) =>
      r.topic === topic &&
      habits[r.rule].group === habits[rule].group &&
      ['active', 'trial', 'paused'].includes(r.stage),
  )
  if (prev?.rule === rule) {
    if (!prev.evidence.includes(origin)) prev.evidence.push(origin)
    if (prev.stage === 'paused') prev.stage = 'trial'
    return prev
  }
  const prior = prev?.stage === 'paused' ? undefined : prev?.id
  if (prev) prev.stage = 'superseded'
  const next: Routine = {
    id: uid(),
    topic,
    rule,
    stage: 'trial',
    created: now,
    prior,
    evidence: [origin],
    successes: [],
    failures: [],
  }
  state.routines.unshift(next)
  return next
}

export function choose(state: Vault, topic: Topic, text: string) {
  if (!state.settings.evolve) return []
  return state.routines.filter((r) => {
    if (r.topic !== topic || !['trial', 'active'].includes(r.stage)) return false
    if (
      habits[r.rule].group === 'length' &&
      /简短|简洁|只说|一句话|详细|深入|展开|长文|\d+\s*字|brief|detail/i.test(text)
    )
      return false
    if (r.rule === 'steps' && /不分|别分|不要分|一段|一句|整段/.test(text)) return false
    if (r.rule === 'sources' && /只看|只用|仅查|只查|单个来源/.test(text)) return false
    return true
  })
}

export function ruleMet(rule: Habit, turn: Turn) {
  const text = turn.answer.trim()
  if (!text || turn.trace.warnings.some((w) => /未核实|没有找到|无法连接/.test(w))) return false
  switch (rule) {
    case 'brief':
      return text.length <= 180
    case 'detail':
      return text.length >= 120 && /比如|例如|示例|举例|for example/i.test(text)
    case 'steps':
      return /(?:^|\n)\s*1[.、）)]/m.test(text) && /(?:^|\n)\s*2[.、）)]/m.test(text)
    case 'sources':
      return (
        new Set(turn.evidence.filter((_, i) => text.includes('[' + (i + 1) + ']')).map((e) => e.host))
          .size >= 2
      )
    case 'official':
      return turn.evidence.some(
        (e, i) =>
          text.includes('[' + (i + 1) + ']') &&
          /\.gov\.|\.gov$|\.edu\.|\.edu$|\.ac\.|\.int$|^docs\./.test(e.host),
      )
  }
}

export function undoRoutine(state: Vault, id: string) {
  const item = state.routines.find((r) => r.id === id)
  if (!item || ['superseded', 'reverted'].includes(item.stage)) return
  item.stage = 'reverted'
  const prev = state.routines.find((r) => r.id === item.prior && r.stage === 'superseded')
  if (prev) prev.stage = prev.successes.length >= 2 ? 'active' : 'trial'
}

export function forgetRoutine(state: Vault, id: string) {
  state.routines = state.routines.filter((h) => h.id !== id)
  for (const rule of state.routines) if (rule.prior === id) delete rule.prior
  for (const c of state.chats)
    for (const t of c.turns) t.trace.applied = t.trace.applied.filter((k) => k !== id)
}

function distill(state: Vault, turn: Turn) {
  if (turn.trace.method === 'device' || turn.action || turn.trace.applied.length) return
  const pool = state.chats
    .flatMap((c) => c.turns)
    .filter(
      (t) =>
        t.id !== turn.id &&
        t.topic === turn.topic &&
        t.feedback === 'ok' &&
        t.trace.method !== 'device' &&
        !t.action &&
        !t.localOnly &&
        !t.trace.applied.length &&
        t.question.trim() !== turn.question.trim(),
    )
  const options: Habit[] =
    turn.topic === 'research' ? ['sources', 'steps', 'detail', 'brief'] : ['steps', 'detail', 'brief']
  for (const rule of options) {
    // 已有同类版本（包括被人否决的版本）时不再主动覆盖其选择。
    if (!ruleMet(rule, turn)) continue
    const match = pool.find((t) => ruleMet(rule, t))
    if (!match) continue
    if (
      state.routines.some((r) => r.topic === turn.topic && habits[r.rule].group === habits[rule].group)
    )
      return
    const born = adapt(state, turn.topic, rule, turn.id, Date.now())
    born.evidence.push(match.id)
    return born
  }
}

// 只消化用户明确给出的反馈。网页、模型文本没有写入习惯的能力。
export function observeFeedback(state: Vault, turn: Turn, value: NonNullable<Turn['feedback']>) {
  if (turn.feedback || turn.localOnly || !state.settings.evolve) return
  if (value !== 'ok' && value !== 'bad') {
    adapt(state, turn.topic, value, turn.id, Date.now())
    turn.feedback = value
    return
  }
  turn.feedback = value
  if (value === 'ok' && !turn.trace.applied.length) return distill(state, turn)
  for (const id of turn.trace.applied) {
    const r = state.routines.find((x) => x.id === id)
    if (!r || !['trial', 'active'].includes(r.stage)) continue
    if (value === 'bad') {
      r.failures.push(turn.id)
      undoRoutine(state, r.id)
      continue
    }
    // 同一问题多次重发不计作独立支持，保存的只有回合标识。
    const seen = state.chats.some((c) =>
      c.turns.some((t) => r.successes.includes(t.id) && t.question.trim() === turn.question.trim()),
    )
    if (!seen && !r.successes.includes(turn.id) && ruleMet(r.rule, turn)) {
      r.successes.push(turn.id)
      if (r.successes.length >= 2) r.stage = 'active'
    }
  }
}
