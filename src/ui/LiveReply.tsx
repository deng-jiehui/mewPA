import { Square } from 'lucide-react'
import { emptyTrace, uid, type Mode, type Turn } from '../core/state'
import { FileCards } from './FileCards'

export interface LiveMessage {
  turn: Turn
  stage: string
  web: boolean
  saving?: boolean
}

export function beginReply(
  question: string,
  mode: Mode,
  web: boolean,
  extras: Pick<Turn, 'files' | 'pictures' | 'modality' | 'retryReceipt' | 'retryAudio'>,
) {
  const at = Date.now()
  const turn: Turn = {
    ...extras,
    id: uid(),
    question,
    answer: '',
    topic: web ? 'research' : 'chat',
    at,
    retryMode: mode,
    localOnly: true,
    trace: emptyTrace(at),
    evidence: [],
  }
  return Object.assign(new AbortController(), {
    turn,
    web,
    saving: false,
    text: '',
    audience: undefined as string | undefined,
    attachment: undefined as import('../core/attachmentContext').AttachmentContext | undefined,
  })
}
export type ActiveReply = ReturnType<typeof beginReply>

// 仅当前页面展示中断内容和原附件，限制解码图片及文档的内存占用。
export function keepOnPage(old: Turn[], turn: Turn) {
  const next = [...old, turn].slice(-40)
  const keep = new Set(next.filter((t) => t.pictures?.length).slice(-3))
  const fileTurns = new Set(next.filter((t) => t.files?.length).slice(-3))
  return next.map((t) => {
    if (t.files && !fileTurns.has(t)) return { ...t, files: undefined, retryMode: undefined }
    if (t.pictures && !keep.has(t)) return { ...t, pictures: undefined, retryMode: undefined }
    return t
  })
}

export function LiveReply({
  message,
  stop,
  zoom,
}: {
  message: LiveMessage
  stop: () => void
  zoom: (uri: string) => void
}) {
  const { turn: t, stage, web } = message
  return (
    <article className={web ? 'panel result live-reply' : 'turn live-reply'} aria-busy="true">
      {!web && (
        <>
          {t.files && <FileCards files={t.files} question={t.question} busy={false} />}
          {t.pictures && (
            <div className="picture-set sent">
              {t.pictures.map((uri, i) => (
                <button key={i} onClick={() => zoom(uri)}>
                  <img src={uri} alt={'本轮图片 ' + (i + 1)} />
                </button>
              ))}
            </div>
          )}
          <div className="question">{t.question}</div>
        </>
      )}
      <div className="answer" role="status" aria-label={stage} aria-live="off">
        {t.answer ? (
          <div className="answer-body stream-body">{t.answer}</div>
        ) : (
          <div className="thinking">
            <i />
            {/文件工具|正在调整查询|正在核对$/.test(stage) && <span>{stage}</span>}
          </div>
        )}
        {web && (
          <button type="button" className="soft-btn" aria-label="停止生成" onClick={stop}>
            <Square size={14} />
          </button>
        )}
      </div>
    </article>
  )
}
