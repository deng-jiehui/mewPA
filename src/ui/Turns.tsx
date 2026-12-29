import { Fragment, useState, lazy, Suspense, type ReactNode } from 'react'
const MediaMemory = lazy(() => import('./MediaMemory').then((m) => ({ default: m.MediaMemory })))
const ReadAloud = lazy(() => import('./Voice').then((x) => ({ default: x.ReadAloud })))
import {
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Feather,
  Globe2,
  History,
  Info,
  RefreshCw,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  X,
  Wallet,
} from 'lucide-react'
import type { Evidence, Habit, Turn } from '../core/state'
import { stateLabel } from '../core/agent'
import { habits, observeFeedback, supports, topics } from '../core/routines'
import { learn } from '../core/memory'
import { safeLink } from '../core/search'
import { Sheet, type Screen } from './kit'

export function SourceLink({ e, index }: { e: Evidence; index: number }) {
  const href = safeLink(e.url)
  return (
    <a className="source-link" rel="noreferrer noopener" target="_blank" href={href || undefined}>
      <div className="meta">
        <span className="source-no">{index + 1}</span>
        <span className="domain">{e.host}</span>
        <span>{e.engine}</span>
        <ExternalLink size={14} />
      </div>
      <b>{e.title}</b>
      <p>{e.snippet}</p>
      {e.date && (
        <small>
          {e.date.length === 10
            ? e.date
            : new Date(e.date).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
        </small>
      )}
    </a>
  )
}

function CitedAnswer({ turn }: { turn: Turn }) {
  const references = (text: string) =>
    text.split(/(\[\d+\])/g).map((s, i) => {
      const ref = /^\[(\d+)\]$/.exec(s)
      const source = ref && turn.evidence[Number(ref[1]) - 1]
      if (source) {
        const href = safeLink(source.url)
        if (href)
          return (
            <a
              key={i}
              aria-label={'来源 ' + ref![1] + ' ' + source.title}
              className="citation"
              href={href}
              rel="noreferrer noopener"
              target="_blank"
            >
              {ref![1]}
            </a>
          )
      }
      return <Fragment key={i}>{s}</Fragment>
    })
  // 只解释模型正文中成对的强调标记。代码、账本和原始摘录仍作为文本处理。
  const formatted = turn.trace.method === 'model' || turn.trace.method === 'grounded'
  const parts = formatted
    ? turn.answer.split(/(```[\s\S]*?```|`[^`\n]*`|\*\*[^\s*`][^*`\n]{0,510}\*\*)/g)
    : [turn.answer]
  return (
    <div className="answer-body">
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{references(part)}</Fragment>
        if (part.startsWith('`')) return <Fragment key={i}>{part}</Fragment>
        return <strong key={i}>{references(part.slice(2, -2))}</strong>
      })}
    </div>
  )
}
export interface TurnProps extends Screen {
  children?: ReactNode
  turn: Turn
  go: (action: NonNullable<Turn['action']>, text: string) => void
  retry?: () => void
  saved: boolean
  web?: boolean
}
export function ResponseView({ v, turn: t, change, toast, go, retry, saved, web, children }: TurnProps) {
  const [sheet, setSheet] = useState<'habit' | 'trace' | 'sources'>()
  const notes = v.memories.filter((n) => t.trace.notes.includes(n.id))
  const applied = v.routines.filter((r) => t.trace.applied.includes(r.id))
  const canLearn =
    saved &&
    !t.feedback &&
    !t.localOnly &&
    v.settings.evolve &&
    ['extract', 'grounded', 'model'].includes(t.trace.method)
  const missed = t.trace.method === 'empty' || t.trace.method === 'unavailable'
  function feedback(val: Habit | 'ok' | 'bad') {
    setSheet(undefined)
    let learned = ''
    void change((v) => {
      const actual = v.chats.flatMap((c) => c.turns).find((z) => z.id === t.id)
      if (!actual) throw Error('找不到这轮对话')
      const trial = observeFeedback(v, actual, val)
      if (trial) learned = habits[trial.rule].label
    }).then(
      (ok) =>
        ok &&
        toast(
          val === 'ok'
            ? learned
              ? '已从两次认可中学到：' + learned + '。下次试用。'
              : '收到你的认可'
            : val === 'bad'
              ? applied.length
                ? '已回退本次习惯'
                : '已标记这次回答'
              : '下次同类问题会试用这一调整',
        ),
    )
  }
  async function confirm(save: boolean) {
    const ok = await change((s) => {
      const actual = s.chats.flatMap((c) => c.turns).find((z) => z.id === t.id)
      if (!actual?.suggestion || actual.suggestedState) throw Error('这条信息已处理')
      if (save) {
        if (!s.settings.memory) throw Error('请先开启长期记忆')
        const note = learn(s, actual.suggestion, Date.now(), 'confirmed', {
          sourceTurn: actual.id,
          ...(actual.modality === 'voice'
            ? { media: { kind: 'voice' as const, count: 1, transcript: actual.suggestion } }
            : {}),
        })
        actual.trace.notes = [note.id]
      }
      actual.suggestedState = save ? 'saved' : 'dismissed'
    })
    if (ok) toast(save ? '已加入记忆' : '不会加入记忆')
  }
  const actionLabels = {
    ledger: '打开月簿',
    settings: '打开设置',
    memory: '管理记忆',
    history: '查看对话',
    remember: '确认记忆',
    clear: '清除',
  }
  return (
    <div className="answer">
      {!web && (
        <div className="answer-head">
          <img src="./icons/mark.svg" alt="" />
          小喵{' '}
          <span
            className={
              t.trace.method === 'grounded' || t.trace.method === 'extract' ? 'network-state' : ''
            }
          >
            {stateLabel(t)}
            {t.trace.context?.summarized || t.trace.context?.clipped ? ' · 已压缩上下文' : ''}
            {t.evidence.length > 0 ? ' · ' + t.evidence.length + ' 条来源' : ''}
          </span>
        </div>
      )}
      {t.mediaReference && t.trace.method !== 'recall' && (
        <details className="memo-reference">
          <summary>
            本轮参考了先前的
            {{ image: '图片描述', voice: '语音转写', file: '文件摘要' }[t.mediaReference.kind]}
          </summary>
          <p>{t.mediaReference.text}</p>
        </details>
      )}
      <CitedAnswer turn={t} />
      {children}
      {!web && !!t.modality && !t.temporary && v.settings.memory && (
        <Suspense fallback={null}>
          <MediaMemory
            turn={t}
            v={v}
            change={change}
            toast={toast}
            open={() => go('memory', t.question)}
          />
        </Suspense>
      )}
      {t.localOnly && t.action === 'memory' && notes.some((m) => m.media?.thumbnails?.length) && (
        <div className="memo-gallery">
          {notes
            .flatMap((m) => m.media?.thumbnails ?? [])
            .map((thumb, i) => (
              <img src={thumb} key={i} alt={'已保存的图片 ' + (i + 1)} />
            ))}
        </div>
      )}
      {t.evidence.some((s) => s.engine.includes('Open-Meteo')) && (
        <p className="fine weather-credit">
          天气数据来自{' '}
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer noopener">
            Open-Meteo
          </a>{' '}
          · 地名来自{' '}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer noopener">
            GeoNames
          </a>
        </p>
      )}
      {t.suggestion && saved && !t.suggestedState && (
        <div className="note-proposal">
          <b>
            <BookmarkPlus size={16} /> 候选记忆
          </b>
          <p>{t.suggestion}</p>
          <div className="action-row">
            <button className="emphasis" onClick={() => confirm(true)}>
              <Check />
              记住
            </button>
            <button onClick={() => confirm(false)}>
              <X />
              忽略
            </button>
          </div>
        </div>
      )}
      {t.suggestedState && <small>{t.suggestedState === 'saved' ? '已加入记忆' : '已忽略'}</small>}
      {t.action && t.action !== 'remember' && (
        <button className="soft-btn to-next" onClick={() => go(t.action!, t.question)}>
          {t.action === 'ledger' ? (
            <Wallet size={17} />
          ) : t.action === 'history' ? (
            <History size={17} />
          ) : null}
          {actionLabels[t.action]}
          <ArrowUpRight size={15} />
        </button>
      )}
      {t.evidence.length > 0 && !web && (
        <button className="source-toggle" onClick={() => setSheet('sources')}>
          <Globe2 size={16} />
          {t.evidence.length} 条来源 <ChevronRight size={14} />
        </button>
      )}
      {missed && !!t.trace.queries.length && (
        <p className="fine">检索词 · {t.trace.queries.join('、')}</p>
      )}
      {t.trace.warnings.length > 0 && <p className="fine">{t.trace.warnings.join('。')}</p>}
      <div className="actions">
        <button
          aria-label="复制回答"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(t.answer)
              toast('已复制')
            } catch {
              toast('请长按回答手动复制')
            }
          }}
        >
          <Copy />
        </button>
        {(!t.localOnly || !!t.pictures) && !t.task && (
          <Suspense fallback={null}>
            <ReadAloud text={t.answer} toast={toast} />
          </Suspense>
        )}
        {canLearn && (
          <>
            <button aria-label="有帮助" onClick={() => feedback('ok')}>
              <ThumbsUp />
            </button>
            <button aria-label="不合适" onClick={() => feedback('bad')}>
              <ThumbsDown />
            </button>
            <button aria-label="调整回答习惯" onClick={() => setSheet('habit')}>
              <SlidersHorizontal />
              调整
            </button>
          </>
        )}
        {t.feedback && (
          <span>
            {t.feedback === 'ok' ? '已认可' : t.feedback === 'bad' ? '不合适' : habits[t.feedback].label}
          </span>
        )}
        {retry && (
          <button aria-label={missed ? '重新搜索' : '重新回答'} onClick={retry}>
            <RefreshCw />
            {missed && '重新搜索'}
          </button>
        )}
        <button className="more" onClick={() => setSheet('trace')}>
          <Info />
          依据
        </button>
      </div>
      {sheet === 'habit' && (
        <Sheet title="下次怎么回答？" onClose={() => setSheet(undefined)}>
          <p className="fine">只在「{topics[t.topic]}」场景试用，可在「记忆 → 偏好」中回退。</p>
          {(Object.keys(habits) as Habit[])
            .filter((h) => supports(t.topic, h))
            .map((h) => (
              <button key={h} className="line-link" onClick={() => feedback(h)}>
                {habits[h].label}
                <ChevronRight size={16} />
              </button>
            ))}
        </Sheet>
      )}
      {sheet === 'sources' && (
        <Sheet title="联网来源" onClose={() => setSheet(undefined)}>
          <div className="meta">
            <Globe2 size={14} />
            {new Date(t.trace.at).toLocaleString('zh-CN')} · {t.evidence.length} 条
          </div>
          {t.evidence.map((s, i) => (
            <SourceLink e={s} index={i} key={s.url} />
          ))}
        </Sheet>
      )}
      {sheet === 'trace' && (
        <Sheet title="这次回答的依据" onClose={() => setSheet(undefined)}>
          <p className="meta">
            <Feather size={15} />
            {stateLabel(t)} · {new Date(t.at).toLocaleString('zh-CN')}
          </p>
          {t.files && (
            <>
              <h3>本次文件</h3>
              {t.files.map((f, i) => (
                <p className="fine" key={i}>
                  文件 {i + 1} · {f.name}
                </p>
              ))}
              <p className="fine">只分析本轮发送的文字。点对话中的文件卡片可核对具体内容。</p>
            </>
          )}
          {t.trace.context && (
            <>
              <h3>本次使用的会话上下文</h3>
              <p className="fine">
                近期 {t.trace.context.recent} 轮 · 摘要 {t.trace.context.summarized} 轮 · 相关召回{' '}
                {t.trace.context.recalled} 轮
              </p>
              <p className="fine">
                只衔接本会话中同一连接的内容。早期记录按目标、更正、待办和相关性抽取原句。
                {t.trace.context.archived
                  ? '本次包含 ' + t.trace.context.archived + ' 轮归档摘要。'
                  : ''}
                {t.trace.context.retained
                  ? '其中 ' + t.trace.context.retained + ' 轮来自更早的压缩记录。'
                  : ''}
                {t.trace.context.clipped ? '较长的近期回答也已节选。' : ''}
              </p>
              {!!t.trace.context.historyChars && !!t.trace.context.sentChars && (
                <p className="fine">
                  可用历史 {t.trace.context.historyChars.toLocaleString('zh-CN')} 字符，本次附带{' '}
                  {t.trace.context.sentChars.toLocaleString('zh-CN')}{' '}
                  字符（含摘要标记）。不含本轮问题和附件。
                </p>
              )}
            </>
          )}
          <h3>引用的记忆</h3>
          {notes.length ? (
            notes.map((n) => (
              <p className="fine" key={n.id}>
                {n.text}
              </p>
            ))
          ) : (
            <p className="fine">没有引用长期记忆</p>
          )}
          <h3>采用的习惯</h3>
          <p className="fine">
            {applied.map((h) => habits[h.rule].label).join('、') || '没有应用额外习惯'}
          </p>
          <h3>联网检索</h3>
          <p className="fine">
            {t.trace.reusedFrom
              ? '引用当前对话上次的资料，未再搜索'
              : t.trace.queries.join(' · ') || '没有向搜索源发送请求'}
          </p>
          {t.trace.channels.map((ch, i) => (
            <div className="meta split" key={i}>
              <span>{ch.name}</span>
              <span>{ch.ok ? ch.count + ' 条候选' : '不可用'}</span>
            </div>
          ))}
          {t.trace.method === 'grounded' && (
            <p className="fine">已检查引用编号和部分数字、文本对应关系。需要准确判断时请核对原网页。</p>
          )}
          {t.evidence.length > 0 && (
            <button className="line-link" onClick={() => setSheet('sources')}>
              核对来源
              <ChevronDown size={16} />
            </button>
          )}
        </Sheet>
      )}
    </div>
  )
}
