import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'
import type { ArchivePage, ArchiveStore, Chat, DigestTurn } from './state'

// 这里只保存已经通过授权、敏感性和可见性检查的问答摘录。压缩不是加密。
const blockSize = 32
const pageLimit = 32
const maxBytes = 80000
const maxEncoded = 128 * 1024
const maxStaging = 32
type Tuple = [string, number, string, string, boolean, boolean]

function pack(entries: DigestTurn[]): ArchivePage {
  const tuples: Tuple[] = entries.map((t) => [t.id, t.at, t.q, t.a, !!t.web, t.modality === 'voice'])
  const bytes = strToU8(JSON.stringify(tuples))
  if (bytes.length > maxBytes) throw Error('会话摘录超出单页大小')
  const zip = deflateSync(bytes, { level: 3 })
  let binary = ''
  for (let i = 0; i < zip.length; i += 4096) binary += String.fromCharCode(...zip.subarray(i, i + 4096))
  return {
    audience: entries[0].audience,
    count: entries.length,
    bytes: bytes.length,
    data: btoa(binary),
  }
}
function packPages(items: DigestTurn[]): ArchivePage[] {
  if (!items.length) return []
  if (items.length > blockSize) {
    const chunks: ArchivePage[] = []
    for (let k = 0; k < items.length; k += blockSize)
      chunks.push(...packPages(items.slice(k, k + blockSize)))
    return chunks
  }
  const bytes = items.reduce((sum, item) => sum + item.q.length + item.a.length + item.id.length + 42, 0)
  // 遇到控制符需要 JSON 转义时，磁盘页仍须可解码。
  if (bytes * 6 > maxBytes && items.length > 1 && strToU8(JSON.stringify(items)).length > maxBytes) {
    const m = Math.floor(items.length / 2)
    return [...packPages(items.slice(0, m)), ...packPages(items.slice(m))]
  }
  return [pack(items)]
}
function read(page: ArchivePage): DigestTurn[] {
  if (
    !page ||
    !Number.isInteger(page.count) ||
    !Number.isInteger(page.bytes) ||
    page.count < 1 ||
    page.count > blockSize ||
    page.bytes < 1 ||
    page.bytes > maxBytes ||
    typeof page.data !== 'string' ||
    page.data.length > maxEncoded
  )
    return []
  try {
    const binary = atob(page.data)
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const result = inflateSync(bytes, { out: new Uint8Array(page.bytes + 1) })
    if (result.length !== page.bytes) return []
    const rows: unknown = JSON.parse(strFromU8(result))
    if (!Array.isArray(rows) || rows.length !== page.count) return []
    const entries: DigestTurn[] = []
    for (const item of rows) {
      if (!Array.isArray(item) || item.length !== 6) return []
      const [id, at, q, a, web, voice] = item
      if (
        typeof id !== 'string' ||
        id.length > 120 ||
        typeof q !== 'string' ||
        q.length > 320 ||
        typeof a !== 'string' ||
        a.length > 260 ||
        !Number.isSafeInteger(at) ||
        typeof web !== 'boolean' ||
        typeof voice !== 'boolean'
      )
        return []
      entries.push({
        id,
        at,
        q,
        a,
        audience: page.audience,
        ...(web ? { web: true } : {}),
        ...(voice ? { modality: 'voice' as const } : {}),
      })
    }
    return entries
  } catch {
    return []
  }
}

function trim(store: ArchiveStore) {
  let used = store.pages.reduce((n, p) => n + p.data.length, 0)
  while (store.pages.length > pageLimit || used > maxEncoded) used -= store.pages.shift()!.data.length
}
export function retain(chat: Chat, item: DigestTurn) {
  if (!item.audience || item.id.length > 120 || item.modality === 'image' || item.modality === 'file')
    return
  const store = chat.retained ?? (chat.retained = { pages: [], pending: [] })
  store.pending.push(item)
  if (store.pending.length < maxStaging) return
  // 不混合授权范围。每次只处理刚从活跃摘要淘汰的一小批，避免重写整个会话。
  const groups = new Map<string, DigestTurn[]>()
  for (const entry of store.pending) {
    const batch = groups.get(entry.audience) ?? []
    batch.push(entry)
    groups.set(entry.audience, batch)
  }
  for (const batch of groups.values()) store.pages.push(...packPages(batch))
  store.pending = []
  trim(store)
}

export function retainedFor(store: ArchiveStore | undefined, audience: string) {
  if (!store) return []
  const pages = store.pages.slice(-pageLimit).filter((p) => p.audience === audience)
  const pending = store.pending
    .slice(-maxStaging)
    .filter((t) => t.audience === audience && t.modality !== 'image' && t.modality !== 'file')
  return [...pages.flatMap(read), ...pending]
}
export function filterRetained(store: ArchiveStore | undefined, keep: (entry: DigestTurn) => boolean) {
  if (!store) return
  const pages: ArchivePage[] = []
  for (const page of store.pages) {
    const rows = read(page)
    const rest = rows.filter(keep)
    if (rest.length) pages.push(...(rest.length === rows.length ? [page] : packPages(rest)))
  }
  const next = { pages, pending: store.pending.filter(keep) }
  trim(next)
  if (next.pages.length || next.pending.length) return next
}
