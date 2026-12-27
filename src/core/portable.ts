import { z } from 'zod'
import { current, learn } from './memory'
import { fresh, type Vault } from './state'
import { adapt, habits, supports } from './routines'

const record = z.strictObject({
  text: z.string().trim().min(1).max(320),
  type: z.enum(['fact', 'preference', 'goal', 'profile']),
  until: z.number().int().positive().optional(),
  pinned: z.boolean(),
})
const rule = z.strictObject({
  topic: z.enum(['plan', 'research', 'chat', 'writing']),
  rule: z.enum(['brief', 'detail', 'steps', 'official', 'sources']),
})
const bundle = z.strictObject({
  format: z.literal('mewPA-notes-1'),
  notes: z.array(record).max(2500),
  routines: z.array(rule).max(20),
})
export function pack(v: Vault, now = Date.now()) {
  const notes = current(v, now).map(({ text, type, pinned, until }) => ({ text, type, pinned, until }))
  const routines = v.routines
    .filter((r) => r.stage === 'active' || r.stage === 'trial')
    .map(({ topic, rule }) => ({ topic, rule }))
  const value = bundle.safeParse({ format: 'mewPA-notes-1', notes, routines })
  if (!value.success) throw Error('内容超出单次导出范围')
  return JSON.stringify(value.data)
}
export interface ImportPlan {
  revision: number
  items: z.infer<typeof record>[]
  routines: z.infer<typeof rule>[]
  skipped: number
}

export function previewPack(v: Vault, text: string, now = Date.now()): ImportPlan {
  if (text.length > 4_000_000) throw Error('文件过大')
  let result
  try {
    result = bundle.parse(JSON.parse(text))
  } catch {
    throw Error('请选择 mewPA 记忆包，账本备份请到月簿导入')
  }
  const same = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s，,。.!！]+/g, '')
  const pool = current(v, now)
  const known = new Set(pool.map((n) => same(n.text)))
  const slots = new Set(pool.map((n) => n.slot).filter(Boolean))
  const plan: ImportPlan = { revision: v.revision, items: [], routines: [], skipped: 0 }
  for (const entry of result.notes) {
    const note = learn(fresh(), entry.text, now, 'import')
    if (
      !v.settings.memory ||
      (entry.until !== undefined && entry.until <= now) ||
      known.has(same(entry.text)) ||
      (note.slot && slots.has(note.slot))
    ) {
      plan.skipped++
      continue
    }
    known.add(same(entry.text))
    if (note.slot) slots.add(note.slot)
    plan.items.push(entry)
  }
  const reserved = new Set(v.routines.map((h) => h.topic + ':' + habits[h.rule].group))
  for (const item of result.routines) {
    const key = item.topic + ':' + habits[item.rule].group
    if (!supports(item.topic, item.rule) || reserved.has(key) || !v.settings.evolve) {
      plan.skipped++
      continue
    }
    reserved.add(key)
    plan.routines.push(item)
  }
  return plan
}
export function applyPack(v: Vault, plan: ImportPlan, now = Date.now()) {
  if (v.revision !== plan.revision) throw Error('本机资料已变动，请重新选择文件')
  const checked = previewPack(
    v,
    JSON.stringify({ format: 'mewPA-notes-1', notes: plan.items, routines: plan.routines }),
    now,
  )
  if (checked.skipped) throw Error('导入内容已过期或有冲突，请重新预览')
  for (const item of checked.items) learn(v, item.text, now, 'import', item)
  for (const h of checked.routines) adapt(v, h.topic, h.rule, 'import', now)
}
