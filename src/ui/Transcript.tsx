import { memo, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ChevronUp, Mic } from 'lucide-react'
import type { Turn } from '../core/state'
import type { ChatFile } from '../core/chatFiles'
import type { DeviceAction } from '../actions/device'
import type { Screen } from './kit'
import { ResponseView, type TurnProps } from './Turns'

import { DraftCard } from './DeviceEditor'
import { LedgerCard } from './LedgerCard'
import { FileCards } from './FileCards'

interface Actions {
  reuse: (files: ChatFile[]) => void
  zoom: (uri: string) => void
  go: TurnProps['go']
  retry: (turn: Turn) => void
  finishCard: (id: string, answer: string, lastId?: string) => void
  edit: (draft: DeviceAction) => void
}

// 列表只在内容变化时更新。事件始终读取当前提交的模式、附件和连接，避免重试时沿用旧权限。
export function useTranscriptActions(actions: Actions) {
  const events = useRef(actions)
  useLayoutEffect(() => {
    events.current = actions
  })
  return events
}

interface Props extends Screen {
  turns: Turn[]
  stored?: Turn[]
  busy: boolean
  events: RefObject<Actions>
  invoke: (op: string, payload?: unknown) => Promise<unknown>
}
const batch = 12

// 仅分批挂载屏幕上的消息。完整会话和压缩归档仍由上下文模块独立检索。
export const Transcript = memo(function Transcript({
  turns,
  stored,
  busy,
  events,
  invoke,
  ...common
}: Props) {
  const [visible, setVisible] = useState(batch)
  const hidden = Math.max(0, turns.length - visible)
  const saved = new Set(stored?.map((t) => t.id))
  const container = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ node: Element; top: number } | null>(null)

  function earlier(manual = false) {
    const list = container.current
    const first = list?.querySelector('.turn')
    if (!list || !first || !hidden || anchor.current) return
    const reveal = manual ? (list.parentElement?.clientHeight ?? 0) * 0.75 : 0
    anchor.current = { node: first, top: first.getBoundingClientRect().top + reveal }
    setVisible((n) => n + batch)
  }
  useLayoutEffect(() => {
    const viewport = container.current!.parentElement!
    // 在前方插入消息后固定原来那一条的屏幕位置。主动点按钮时多展示约一屏。
    const before = anchor.current
    if (before?.node.isConnected)
      viewport.scrollTop += before.node.getBoundingClientRect().top - before.top
    anchor.current = null
    if (!hidden) return
    let previous = viewport.scrollTop
    const scroll = () => {
      const y = viewport.scrollTop
      if (y < 260 && y < previous) earlier()
      previous = y
    }
    viewport.addEventListener('scroll', scroll, { passive: true })
    return () => viewport.removeEventListener('scroll', scroll)
  }, [hidden])
  return (
    <div ref={container} className="transcript">
      {hidden > 0 && (
        <button className="earlier-turns" type="button" onClick={() => earlier(true)}>
          <ChevronUp size={16} />
          查看更早的对话 · 还有 {hidden} 轮
        </button>
      )}
      {turns.slice(hidden).map((t, i) => (
        <Message
          key={t.id}
          turn={t}
          last={i + hidden === turns.length - 1}
          saved={saved.has(t.id)}
          busy={busy}
          events={events}
          invoke={invoke}
          {...common}
        />
      ))}
    </div>
  )
})

type MessageProps = Omit<Props, 'turns' | 'stored'> & { turn: Turn; last: boolean; saved: boolean }

// 向上翻页时，已经挂载过的回答沿用原有内容和交互状态。
const Message = memo(function Message({
  turn: t,
  last,
  saved,
  busy,
  events,
  invoke,
  ...common
}: MessageProps) {
  return (
    <article className="turn">
      {t.files && (
        <FileCards
          files={t.files}
          scope={t.fileScope}
          onDemand={!!t.trace.fileTools}
          question={t.question}
          busy={busy}
          reuse={() => events.current.reuse(t.files!)}
        />
      )}
      {t.pictures && (
        <div className="picture-set sent">
          {t.pictures.map((uri, i) => (
            <button key={i} onClick={() => events.current.zoom(uri)}>
              <img src={uri} alt={'本轮图片 ' + (i + 1)} />
            </button>
          ))}
        </div>
      )}
      {t.modality === 'voice' && (
        <div className="voice-origin">
          <Mic size={13} />
          语音转写
        </div>
      )}
      <div className="question">{t.question}</div>
      <ResponseView
        {...common}
        turn={t}
        older={!last}
        go={(action, text) => events.current.go(action, text)}
        saved={saved}
        retry={
          last &&
          !busy &&
          ((t.interrupted && t.retryMode) ||
            (!t.localOnly && !t.action) ||
            t.trace.method === 'empty' ||
            t.trace.method === 'unavailable')
            ? () => events.current.retry(t)
            : undefined
        }
      >
        {t.task &&
          (t.task.kind === 'ledger' ? (
            <LedgerCard
              plan={t.task}
              invoke={invoke}
              toast={common.toast}
              complete={(text, lastId) => events.current.finishCard(t.id, text, lastId)}
            />
          ) : (
            <DraftCard
              draft={t.task}
              edit={() => {
                if (t.task && t.task.kind !== 'ledger') events.current.edit(t.task)
              }}
            />
          ))}
      </ResponseView>
    </article>
  )
})
