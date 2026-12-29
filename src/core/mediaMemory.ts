import { blocked, current, learn } from './memory'
import { condense } from './context'
import { bm25 } from './ranking'
import type { MediaKind, MediaNote, Turn, Vault } from './state'
export const mediaNames: Record<MediaKind, string> = { image: '图片', file: '文件', voice: '语音' }
export function mediaDraft(turn: Turn) {
  return turn.modality === 'voice' ? turn.question : condense(turn.answer, 280, turn.question)
}
export function canKeep(turn: Turn) {
  return (
    !!turn.modality &&
    !turn.temporary &&
    !turn.task &&
    !turn.action &&
    !turn.suggestion &&
    (turn.modality === 'voice' || !turn.trace.notes.length) &&
    (turn.trace.method === 'model' || turn.trace.method === 'grounded')
  )
}
export function confirmMedia(
  v: Vault,
  turn: Turn,
  draft: string,
  thumbnails: string[],
  now = Date.now(),
) {
  if (!canKeep(turn) || !turn.modality || !v.settings.memory) throw Error('此内容不能加入长期记忆。')
  const kind = turn.modality
  const value = draft.trim()
  if (!value || value.length > (kind === 'voice' ? 3000 : 320) || blocked(value))
    throw Error('请先移除敏感信息，核对要保存的内容。')
  const media: MediaNote = { kind, count: turn.pictures?.length || turn.files?.length || 1 }
  if (thumbnails.length) {
    if (
      kind !== 'image' ||
      !turn.pictures ||
      thumbnails.length !== turn.pictures.length ||
      thumbnails.length > 3 ||
      thumbnails.some(
        (s) =>
          s.length > 52000 ||
          !/^data:image\/jpeg;base64,\/9j\/[a-z0-9+/]+=*$/i.test(s) ||
          turn.pictures!.includes(s),
      )
    )
      throw Error('缩略图无效，可以只保存文字摘要。')
    media.thumbnails = thumbnails
  }
  if (kind === 'voice') media.transcript = value
  const text = kind === 'voice' ? condense(value, 320) : value
  return learn(v, text, now, 'confirmed', { sourceTurn: turn.id, type: 'fact', media })
}
export function recallMedia(v: Vault, q: string, now: number) {
  if (
    !/(?:记得|保存[过的了]?|记住[过的了]?|存下|存的|记忆里|以前发过|上次发|上次那|之前发|之前那)/.test(q)
  )
    return
  const kind: MediaKind | undefined = /图片|照片|图里|张图|截图/.test(q)
    ? 'image'
    : /语音|音频|录音|转写/.test(q)
      ? 'voice'
      : /文档|文件|附件|表格|PDF/i.test(q)
        ? 'file'
        : undefined
  if (!kind) return
  const candidates = current(v, now).filter((n) => n.media?.kind === kind)
  const scores = bm25(
    q,
    candidates.map((n) => n.media?.transcript || n.text),
  )
  const ranked = candidates
    .map((n, i) => ({ n, score: scores[i] }))
    .sort((a, b) => b.score - a.score || b.n.created - a.n.created)
  return { kind, items: ranked.slice(0, 3).map((x) => x.n) }
}
export async function thumbnail(uri: string) {
  if (!uri.startsWith('data:image/jpeg;base64,')) throw Error('请重新选择图片。')
  const image = new Image()
  image.src = uri
  try {
    await image.decode()
    const scale = Math.min(1, 220 / Math.max(image.naturalHeight, image.naturalWidth))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('设备无法生成缩略图。')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.68)
    if (data.length > 52000) throw Error('缩略图太大，可以只存文字。')
    return data
  } finally {
    image.removeAttribute('src')
  }
}
