import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Paperclip, X } from 'lucide-react'
import { attachmentLabel, type AttachmentContext } from '../core/attachmentContext'
import type { Chat, Turn } from '../core/state'
import type { DeviceVault } from '../core/vault'
import { Sheet, type Toast } from './kit'

export function useChatAttachments(
  db: DeviceVault,
  chatId: string,
  chat: Chat | undefined,
  history: boolean,
  toast: Toast,
) {
  const [items, setItems] = useState<AttachmentContext[]>([])
  const [active, setActive] = useState<AttachmentContext>()
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  // 打断和发送下一问可能发生在同一帧，直接交接刚获准的资料。
  const current = useRef<AttachmentContext | undefined>(undefined)
  const select = useCallback((item?: AttachmentContext) => {
    current.current = item
    setActive(item)
  }, [])
  const reset = useCallback(() => {
    select()
    setItems([])
    setReload((n) => n + 1)
  }, [select])
  const retain = (context: AttachmentContext) => {
    select(context)
    setItems((old) =>
      old.some((c) => c.id === context.id)
        ? old.map((c) => (c.id === context.id ? context : c))
        : [...old, context],
    )
  }
  // 仅在打开历史/切换对话时取回本对话的记录，普通输入和逐字输出不重复读取。
  useLayoutEffect(() => {
    let cancelled = false
    select()
    setItems([])
    const ids = history ? chat?.attachmentIds : undefined
    setLoading(!!ids?.length)
    if (!ids?.length) return
    void db
      .attachments(chatId, ids)
      .then((records) => {
        if (cancelled) return
        setItems(records)
        select(records.find((c) => c.id === chat?.activeAttachment))
        if (records.length !== ids.length) toast('部分附件已无法读取')
      })
      .catch(() => {
        if (!cancelled) toast('读取附件失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [db, chatId, history, reload, select, toast])
  return { items, active, selected: () => current.current, select, retain, reset, loading }
}

export function restoreCards(turns: Turn[], items: AttachmentContext[]) {
  if (!items.length) return turns
  const records = new Map(items.map((item) => [item.id, item]))
  return turns.map((t) => {
    const item = records.get(t.id)
    if (!item) return t
    return {
      ...t,
      files: item.originals,
      pictures: item.source.kind === 'pictures' ? item.source.pictures : undefined,
    }
  })
}

export function ChatAttachments({
  items,
  active,
  choose,
  busy,
}: {
  items: AttachmentContext[]
  active?: AttachmentContext
  choose: (context?: AttachmentContext) => void
  busy: boolean
}) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <div className="attachment-context">
      <button type="button" aria-label="本对话附件" disabled={busy} onClick={() => setOpen(true)}>
        <Paperclip size={14} />
        <span>{active ? '引用中 · ' + attachmentLabel(active) : '本对话附件 · ' + items.length}</span>
        <ChevronDown size={14} />
      </button>
      {active && (
        <button type="button" aria-label="停止引用附件" disabled={busy} onClick={() => choose()}>
          <X size={15} />
        </button>
      )}
      {open && (
        <Sheet title="本对话附件" onClose={() => setOpen(false)}>
          {items.map((c, i) => (
            <button
              type="button"
              key={c.id}
              className="line-link attachment-choice"
              aria-pressed={c.id === active?.id}
              onClick={() => {
                setOpen(false)
                choose(c)
              }}
            >
              <span>
                {i + 1}. {c.originals?.map((f) => f.name).join('、') || attachmentLabel(c)}
                <small>
                  {c.source.kind === 'statement' ? attachmentLabel(c) + ' · ' : ''}
                  {c.history[0]?.question}
                </small>
              </span>
              {c.id === active?.id && <Check size={18} />}
            </button>
          ))}
        </Sheet>
      )}
    </div>
  )
}
