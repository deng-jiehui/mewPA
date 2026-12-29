import { fresh, type Vault, type Turn, type Chat } from './state'
import { appendTurn } from './context'
import type { AttachmentContext } from './attachmentContext'

export interface AttachmentWrite {
  turn: Turn
  context: AttachmentContext
}
const attachmentKey = (chat: string, id: string) => ['attachment', chat, id]
const progressKey = (chat: string, id: string) => ['attachment-progress', chat, id]

function saveAttachment(value: Vault, store: IDBObjectStore, { turn, context }: AttachmentWrite) {
  if (
    !value.settings.history ||
    turn.temporary ||
    turn.interrupted === 'failed' ||
    !turn.answer.trim() ||
    turn.task ||
    turn.trace.method !== 'model' ||
    !turn.localOnly ||
    !context.chat ||
    !context.id ||
    turn.trace.audience !== context.audience
  )
    throw Error('当前附件不可保存')
  const chat: Chat = value.chats.find((c) => c.id === context.chat) ?? {
    id: context.chat,
    at: turn.at,
    turns: [],
  }
  // 对话只存问答和文件 ID，预览用的数据单独保存，不复制到每轮消息。
  const { files, pictures, ...record } = turn
  appendTurn(chat, record)
  const ids = (chat.attachmentIds ??= [])
  if (!ids.includes(context.id)) {
    ids.push(context.id)
    store.put(context, attachmentKey(chat.id, context.id))
  }
  chat.activeAttachment = context.id
  // 后续只写小型状态，不随每次追问重新写入全文和图片。
  const { source, history } = context
  const scope =
    source.kind === 'statement'
      ? { month: source.month, summary: source.summary, full: source.full }
      : undefined
  store.put(
    { history, scope, recipient: context.recipient, audience: context.audience },
    progressKey(chat.id, context.id),
  )
  value.chats = [chat, ...value.chats.filter((c) => c.id !== chat.id)].slice(0, 100)
}
export type DeviceVault = Awaited<ReturnType<typeof openVault>>
export async function openVault(name = 'mewpa-vault') {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('local')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(Error('其他窗口正在使用资料库'))
  })
  db.onversionchange = () => db.close()
  function run(
    mutate?: (value: Vault) => void,
    erase = false,
    attachment?: AttachmentWrite,
  ): Promise<Vault> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('local', mutate || erase ? 'readwrite' : 'readonly')
      const store = tx.objectStore('local')
      const read = store.get('device')
      let value: Vault
      let error: unknown
      read.onsuccess = () => {
        try {
          value = read.result ?? fresh()
          if (value.version !== 1) throw Error('资料库版本不兼容，请更新应用')
          const before = mutate
            ? value.chats.map((c) => ({ id: c.id, ids: c.attachmentIds?.slice() }))
            : []
          if (erase) {
            store.clear()
            const rev = value.revision
            value = fresh()
            value.revision = rev
          }
          if (mutate) {
            const ret: unknown = mutate(value)
            if (ret instanceof Promise) throw Error('资料库事务不能跨异步操作')
          }
          if (mutate || erase) {
            if (attachment) saveAttachment(value, store, attachment)
            // 单删、清空、遗忘或历史容量淘汰，都与附件删除在同一事务完成。
            for (const old of before) {
              if (!old.ids?.length) continue
              const remaining = new Set(value.chats.find((c) => c.id === old.id)?.attachmentIds)
              for (const id of old.ids)
                if (!remaining.has(id)) {
                  store.delete(attachmentKey(old.id, id))
                  store.delete(progressKey(old.id, id))
                }
            }
            value.revision++
            store.put(value, 'device')
          }
        } catch (e) {
          error = e
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(error ?? tx.error ?? Error('写入已取消'))
    })
  }
  return {
    load: () => run(),
    change: (fn: (v: Vault) => void, attachment?: AttachmentWrite) => run(fn, false, attachment),
    attachments: (chat: string, ids: string[]) =>
      new Promise<AttachmentContext[]>((resolve, reject) => {
        const tx = db.transaction('local', 'readonly')
        const store = tx.objectStore('local')
        const found: AttachmentContext[] = []
        for (const id of ids) {
          const read = store.get(attachmentKey(chat, id))
          const progress = store.get(progressKey(chat, id))
          progress.onsuccess = () => {
            const item: AttachmentContext | undefined = read.result
            if (item?.chat !== chat || item.id !== id || !progress.result) return
            const { scope, history } = progress.result
            item.audience = progress.result.audience ?? item.audience
            item.recipient = progress.result.recipient ?? item.recipient
            if (item.source.kind === 'statement') {
              if (typeof scope?.full !== 'boolean') return
              item.source = {
                ...item.source,
                summary: scope.summary,
                month: scope.month,
                full: scope.full,
              }
            }
            item.history = history
            found.push(item)
          }
        }
        tx.oncomplete = () => resolve(found)
        tx.onabort = () => reject(tx.error ?? Error('读取附件失败'))
      }),
    reset: () => run(undefined, true),
    close: () => db.close(),
  }
}
