import type { Statement } from '../ledger/statement'
import type { ChatFile, FileExcerpt } from './chatFiles'
import { condense } from './context'
import { blocked } from './memory'

// 附件按对话和发送批次独立存储，只有获准的内容能进入对应的模型请求。
export type StatementSource = {
  kind: 'statement'
  statement: Statement & { fileText: string }
  full: boolean
  summary: string
  month: string
}
export type AttachmentSource =
  | StatementSource
  | { kind: 'files'; files: FileExcerpt[] }
  | { kind: 'pictures'; pictures: string[] }
  | { kind: 'audio'; transcript: string }

export interface AttachmentContext {
  id: string
  chat: string
  audience: string
  recipient: string
  originals?: ChatFile[]
  source: AttachmentSource
  history: { question: string; answer: string }[]
}

export function selectAttachment(
  question: string,
  active?: AttachmentContext,
  library: AttachmentContext[] = [],
) {
  if (!active || library.length < 2) return active
  const available = library.filter((c) => c.chat === active.chat && c.recipient === active.recipient)
  const named = available.filter((c) =>
    c.originals?.some((f) => question.toLowerCase().includes(f.name.toLowerCase())),
  )
  if (named.length) return named.find((c) => c.id === active.id) ?? named.at(-1)
  const order = question.match(/第\s*(\d+|[一二三四五六七八九])\s*份(?:文件|附件|文档|资料|表格|账单)?/)
  if (order) {
    const index = Number(order[1]) || '一二三四五六七八九'.indexOf(order[1]) + 1
    return available[index - 1] ?? active
  }
  const kind = /账单|流水|交易对方|交易单号|店铺名/.test(question)
    ? 'statement'
    : /(?:照片|图片|截图|图中|图上|图里)/.test(question)
      ? 'pictures'
      : /录音|转写|音频/.test(question)
        ? 'audio'
        : undefined
  if (kind && kind !== active.source.kind)
    return available.findLast((c) => c.source.kind === kind) ?? active
  return active
}

export function rememberAttachment(
  context: AttachmentContext,
  question: string,
  answer: string,
  stopped = false,
): AttachmentContext {
  const previous = context.history
  // 保留首问中的目标和最近几轮。原文始终单独保留，不随问答摘要压缩。
  const history = previous.length < 8 ? previous : [previous[0], ...previous.slice(-6)]
  const text = blocked(answer) ? '' : condense(answer, 760, question)
  const entry = {
    question: context.source.kind === 'audio' && !previous.length ? '语音转写' : condense(question, 360),
    answer: (stopped ? '[回答中断，未完成]' : '') + text,
  }
  return { ...context, history: [...history, entry] }
}

export function attachmentHistory(context: AttachmentContext, limit = 3600) {
  if (!context.history.length || limit < 120) return ''
  const recent = context.history.slice(-3)
  const turns = context.history.length > 3 ? [context.history[0], ...recent] : recent
  const room = Math.floor((limit - 42) / turns.length) - 12
  const text = turns.map(({ question, answer }) => {
    const q = condense(question, Math.min(room, Math.max(Math.floor(room / 2), room - answer.length)))
    return '问：' + q + '\n答：' + condense(answer, room - q.length)
  })
  return '此前问答仅作背景，以原始资料和最新问题为准。\n' + text.join('\n') + '\n'
}

// 现有电脑端限制识图文本 3000 字、长文末条 3100 字。优先保证当前问题完整。
export function followQuestion(context: AttachmentContext, question: string) {
  const background = attachmentHistory(context, 2990 - question.length)
  return background ? background + '当前问题：' + question : question
}

export function attachmentLabel({ source }: AttachmentContext) {
  switch (source.kind) {
    case 'statement':
      return source.full ? '账单整表' : '账单汇总'
    case 'files':
      return (
        (source.files.length === 1 ? source.files[0].name : source.files.length + ' 份文件') +
        (source.files.some((f) => f.partial) ? ' · 节选' : '')
      )
    case 'pictures':
      return source.pictures.length + ' 张图片'
    case 'audio':
      return '音频转写'
  }
}
