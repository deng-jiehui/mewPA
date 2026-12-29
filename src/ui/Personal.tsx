import { mediaNames } from '../core/mediaMemory'
import { condense } from '../core/context'
import { hasSynsets } from '../core/synsets'
import { availableEncoder } from '../core/semantic'
import { useState, useEffect, useMemo } from 'react'
import {
  Bookmark,
  Mic,
  FileText,
  Image as Picture,
  Plus,
  Search,
  Clock3,
  PencilLine,
  History,
  Flower2,
  Trash2,
  Undo2,
  Check,
  ChevronRight,
  ChevronDown,
  Pause,
  Play,
  Pin,
  Link2,
} from 'lucide-react'
import { blocked, current, forget, learn, links, rollback, timeline, rankMemories } from '../core/memory'
import { adapt, forgetRoutine, habits, supports, topics, undoRoutine } from '../core/routines'
import type { Habit, Memory, NoteType, Routine, Topic } from '../core/state'
import { Empty, Sheet, Toggle, when, type Screen } from './kit'

const types = { profile: '个人信息', preference: '偏好', goal: '目标', fact: '事项' }
const origins = { manual: '手动添加', chat: '主动告知', confirmed: '确认保存', import: '记忆包' }
const stages = {
  trial: '试用中',
  active: '常用',
  paused: '已暂停',
  superseded: '被替代',
  reverted: '已回退',
}
type Filter = NoteType | 'all' | 'expired' | 'history' | 'media'
type LibraryItem = (Memory & { item: 'note' }) | (Routine & { item: 'routine' })
const labels: Record<Filter, string> = {
  all: '全部',
  preference: '偏好',
  media: '图文与语音',
  profile: '个人信息',
  goal: '目标',
  fact: '事项',
  expired: '已到期',
  history: '历史版本',
}

export function libraryItems(
  v: Screen['v'],
  filter: Filter,
  query: string,
  relatedIds: string[],
  now = Date.now(),
): LibraryItem[] {
  const word = query.trim().toLowerCase()
  const result: LibraryItem[] = []
  const notes =
    filter === 'expired'
      ? v.memories.filter((m) => !m.ended && m.until !== undefined && m.until <= now)
      : current(v, now)
  for (const note of notes) {
    if (
      filter === 'media' ? !note.media : filter !== 'all' && filter !== 'expired' && filter !== note.type
    )
      continue
    if (
      word &&
      !(
        note.text +
        ' ' +
        types[note.type] +
        (note.media ? ' ' + mediaNames[note.media.kind] + ' ' + (note.media.transcript ?? '') : '')
      )
        .toLowerCase()
        .includes(word) &&
      !relatedIds.includes(note.id)
    )
      continue
    result.push({ ...note, item: 'note' })
  }
  if (['preference', 'all', 'history'].includes(filter)) {
    for (const rule of v.routines) {
      if ((filter === 'history') !== ['superseded', 'reverted'].includes(rule.stage)) continue
      const detail = habits[rule.rule]
      if (
        word &&
        !['偏好', topics[rule.topic], detail.label, detail.guide, stages[rule.stage]]
          .join(' ')
          .toLowerCase()
          .includes(word)
      )
        continue
      result.push({ ...rule, item: 'routine' })
    }
  }
  const pinned = (m: LibraryItem) => Number(m.item === 'note' && m.pinned)
  return result.sort((a, b) => pinned(b) - pinned(a) || b.created - a.created)
}

const frequent: Filter[] = ['all', 'preference', 'media']
const extra = (Object.keys(labels) as Filter[]).filter((key) => !frequent.includes(key))
function LibraryFilters({ value, select }: { value: Filter; select: (key: Filter) => void }) {
  const [more, setMore] = useState(false)
  const other = extra.includes(value)
  return (
    <>
      <div className="chips library-chips" role="group" aria-label="筛选记忆与偏好">
        {frequent.map((key) => (
          <button
            key={key}
            className={value === key ? 'selected' : ''}
            aria-pressed={value === key}
            onClick={() => select(key)}
          >
            {labels[key]}
          </button>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={more}
          className={other ? 'selected' : ''}
          onClick={() => setMore(true)}
        >
          {other ? labels[value] : '更多'} <ChevronDown size={14} />
        </button>
      </div>
      {more && (
        <Sheet title="更多筛选" onClose={() => setMore(false)}>
          {extra.map((key) => (
            <button
              key={key}
              className="line-link"
              aria-pressed={value === key}
              onClick={() => {
                select(key)
                setMore(false)
              }}
            >
              {labels[key]}
              {value === key && <Check size={18} />}
            </button>
          ))}
        </Sheet>
      )}
    </>
  )
}

export function Memories({ v, change, toast }: Screen) {
  const [keyword, setKeyword] = useState('')
  const [filter, setFilter] = useState<Filter>(() =>
    typeof location !== 'undefined' && location.hash === '#growth' ? 'preference' : 'all',
  )
  const [adding, setAdding] = useState(false)
  const [edit, setEdit] = useState<Memory | null | 'new'>(null)
  const [detail, setDetail] = useState<string>()
  const [text, setText] = useState('')
  const [until, setUntil] = useState('')
  const [kind, setKind] = useState<NoteType>('fact')
  const [remove, setRemove] = useState(false)
  const [semantic, setSemantic] = useState(!!availableEncoder())
  const [wordNet, setWordNet] = useState(hasSynsets)
  useEffect(() => {
    const ready = () => {
      setSemantic(!!availableEncoder())
      setWordNet(hasSynsets())
    }
    window.addEventListener('mew-vectors', ready)
    ready()
    return () => window.removeEventListener('mew-vectors', ready)
  }, [])
  const relatedIds = useMemo(
    () =>
      keyword.trim() && (semantic || wordNet)
        ? rankMemories(v, keyword, Date.now(), 8).map((n) => n.id)
        : [],
    [keyword, v, semantic, wordNet],
  )
  const active = current(v)
  const found = v.memories.find((m) => m.id === detail)
  const [focus, setFocus] = useState<Routine>()
  const [create, setCreate] = useState(false)
  const [topic, setTopic] = useState<Topic>('chat')
  const [rule, setRule] = useState<Habit>('brief')
  function start(item?: Memory) {
    setDetail(undefined)
    setRemove(false)
    setEdit(item ?? 'new')
    setText(item?.media?.transcript ?? item?.text ?? '')
    setKind(item?.type ?? 'fact')
    setUntil(
      item?.until
        ? new Date(item.until - new Date(item.until).getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 10)
        : '',
    )
  }
  async function save() {
    const expires = until ? new Date(until + 'T23:59:59').getTime() : undefined
    if (
      await change((s) => {
        const voice = edit && edit !== 'new' && edit.media?.kind === 'voice' ? edit.media : undefined
        if (voice && (text.length > 3000 || blocked(text))) throw Error('请核对转写长度并移除敏感信息。')
        learn(s, voice ? condense(text, 320) : text, Date.now(), 'manual', {
          media: voice ? { ...voice, transcript: text.trim() } : undefined,
          type: kind,
          until: expires,
          replace: edit && edit !== 'new' ? edit.id : undefined,
        })
      })
    ) {
      setEdit(null)
      setFilter('all')
      setKeyword('')
      toast('已保存到本机')
    }
  }
  const related = detail ? links(v, detail) : []
  const versions = detail ? timeline(v, detail) : []
  const items = libraryItems(v, filter, keyword, relatedIds)
  const liveRules = v.routines.filter((r) => !['superseded', 'reverted'].includes(r.stage))
  const liveCount = active.length + liveRules.length
  const preferenceCount = liveRules.length + active.filter((m) => m.type === 'preference').length
  const history = filter === 'history'
  const beginNote = (category: NoteType) => {
    setAdding(false)
    start()
    setKind(category)
  }
  return (
    <div className="page body-pad personal-library">
      <div className="section-title library-title">
        <div>
          <h2>记忆与偏好</h2>
          <small>
            共 {liveCount} 项 · {preferenceCount} 项偏好
          </small>
        </div>
        <button
          className="text-btn"
          aria-label="新增记忆或偏好"
          disabled={!v.settings.memory && !v.settings.evolve}
          onClick={() => setAdding(true)}
        >
          <Plus size={18} />
          新增
        </button>
      </div>
      <div className="panel library-controls">
        <Toggle
          label="长期记忆"
          hint={
            v.settings.memory
              ? semantic || wordNet
                ? '只保存你确认的信息 · 本机语义检索'
                : '只保存你确认的信息'
              : '已暂停，原有记录已保留'
          }
          checked={v.settings.memory}
          onChange={(on) =>
            void change((s) => {
              s.settings.memory = on
            })
          }
        />
        <Toggle
          label="从反馈中学习"
          hint={v.settings.evolve ? '根据你的反馈调整回答方式' : '已暂停应用和学习回答偏好'}
          checked={v.settings.evolve}
          onChange={(on) =>
            void change((s) => {
              s.settings.evolve = on
            })
          }
        />
      </div>
      <label className="search-field library-search">
        <Search size={17} />
        <input
          type="search"
          aria-label="检索记忆与偏好"
          placeholder="搜索信息、喜好或回答方式"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </label>
      <LibraryFilters value={filter} select={setFilter} />
      {items.length ? (
        <div className="panel library-rows">
          {items.map((item) => {
            const isNote = item.item === 'note'
            const mark = isNote
              ? item.media
                ? mediaNames[item.media.kind] + '记忆'
                : types[item.type]
              : topics[item.topic] + ' · ' + stages[item.stage]
            const text = isNote ? item.text : habits[item.rule].label
            const secondary = isNote
              ? origins[item.source] + (item.until ? ' · ' + when(item.until) + ' 到期' : '')
              : habits[item.rule].guide
            return (
              <button
                className="library-item"
                key={item.id}
                onClick={() => {
                  if (item.item === 'note') {
                    setDetail(item.id)
                    setRemove(false)
                  } else setFocus(item)
                }}
              >
                <span
                  className={
                    'library-symbol' + (!isNote || item.type === 'preference' ? ' preference' : '')
                  }
                >
                  {isNote && item.media?.thumbnails?.length ? (
                    <img className="memory-preview" src={item.media.thumbnails[0]} alt="图片记忆" />
                  ) : isNote ? (
                    item.pinned ? (
                      <Pin />
                    ) : item.media?.kind === 'voice' ? (
                      <Mic />
                    ) : item.media?.kind === 'file' ? (
                      <FileText />
                    ) : item.media?.kind === 'image' ? (
                      <Picture />
                    ) : (
                      <Bookmark />
                    )
                  ) : (
                    <Flower2 />
                  )}
                </span>
                <span className="library-copy">
                  <small>{mark}</small>
                  <b className={isNote && item.media ? 'media-summary' : undefined}>{text}</b>
                  <small>{secondary}</small>
                  {!isNote && item.stage === 'trial' && (
                    <span className="rule-progress">
                      <span style={{ width: Math.min(100, item.successes.length * 50) + '%' }} />
                    </span>
                  )}
                </span>
                <ChevronRight size={16} />
              </button>
            )
          })}
        </div>
      ) : (
        <Empty
          icon={Bookmark}
          title={keyword || filter !== 'all' ? '没有匹配的内容' : '你想让我记住什么？'}
        >
          {filter === 'history'
            ? '被替换或回退的回答方式会在这里。'
            : keyword || filter !== 'all'
              ? '可以换个关键词，或在全部中查看。'
              : '在对话里说“记住，我喜欢桂花茶”，或点新增设置偏好。'}
        </Empty>
      )}
      <details className="panel guide learning-info">
        <summary>
          偏好怎样生效？
          <ChevronRight size={16} />
        </summary>
        <p>
          生活偏好与个人信息保存在手机上。回答偏好按场景试用，获得两次不同问题的有效认可后会转为常用。你可以暂停、回退或移除它们。
        </p>
        <p>这次提出的要求优先。配对电脑只使用选中的回答方式，不发送你的个人记忆。</p>
      </details>
      {adding && (
        <Sheet title="新增记忆或偏好" onClose={() => setAdding(false)}>
          <button
            className="line-link mode-row"
            disabled={!v.settings.memory}
            onClick={() => beginNote('fact')}
          >
            <Bookmark />
            <span>
              添加记忆<small>个人信息、目标或需要记住的事</small>
            </span>
            <ChevronRight />
          </button>
          <button
            className="line-link mode-row"
            disabled={!v.settings.memory}
            onClick={() => beginNote('preference')}
          >
            <Pin />
            <span>
              生活偏好<small>饮食、兴趣、喜好和忌口</small>
            </span>
            <ChevronRight />
          </button>
          <button
            className="line-link mode-row"
            disabled={!v.settings.evolve}
            onClick={() => {
              setAdding(false)
              setCreate(true)
            }}
          >
            <Flower2 />
            <span>
              回答偏好<small>简短回答、分步骤说明或核对来源</small>
            </span>
            <ChevronRight />
          </button>
        </Sheet>
      )}
      {edit && (
        <Sheet
          title={edit === 'new' ? (kind === 'preference' ? '添加生活偏好' : '添加记忆') : '编辑记忆'}
          onClose={() => setEdit(null)}
        >
          <label className="form-line">
            内容
            <textarea
              placeholder="例如，我喜欢喝无糖拿铁"
              value={text}
              maxLength={edit !== 'new' && edit.media?.kind === 'voice' ? 3000 : 320}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="chips wrap">
            {(Object.keys(types) as NoteType[]).map((t) => (
              <button className={t === kind ? 'selected' : ''} key={t} onClick={() => setKind(t)}>
                {types[t]}
              </button>
            ))}
          </div>
          <label className="form-line">
            有效期至（留空长期保存）
            <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <button className="primary" disabled={!text.trim() || !v.settings.memory} onClick={save}>
            保存记忆
          </button>
        </Sheet>
      )}
      {found && (
        <Sheet title="记忆详情" onClose={() => setDetail(undefined)}>
          {found.media && <h3>{mediaNames[found.media.kind]}记忆</h3>}
          {!!found.media?.thumbnails?.length && (
            <div className="memo-gallery memo-full">
              {found.media.thumbnails.map((thumb, i) => (
                <img key={i} src={thumb} alt={'已保存的图片 ' + (i + 1)} />
              ))}
            </div>
          )}
          <p className="note-body memo-transcript">{found.media?.transcript ?? found.text}</p>
          <span className="meta">
            <Clock3 size={14} />
            {new Date(found.created).toLocaleString('zh-CN')} · {origins[found.source]}
          </span>
          {remove ? (
            <>
              <p className="fine">确认删除全部版本和引用它的相关对话片段？此操作无法撤销。</p>
              <button
                className="primary danger"
                onClick={async () => {
                  if (await change((s) => forget(s, found.id))) {
                    setDetail(undefined)
                    toast('已遗忘这条记忆')
                  }
                }}
              >
                确认遗忘
              </button>
            </>
          ) : (
            <>
              <div className="action-row">
                {filter !== 'expired' && v.settings.memory && (
                  <>
                    <button onClick={() => start(found)}>
                      <PencilLine />
                      编辑
                    </button>
                    <button
                      onClick={() =>
                        void change((s) => {
                          const item = s.memories.find((m) => m.id === found.id)
                          if (item) item.pinned = !item.pinned
                        })
                      }
                    >
                      <Pin />
                      {found.pinned ? '取消置顶' : '置顶'}
                    </button>
                  </>
                )}
                <button className="red" onClick={() => setRemove(true)}>
                  <Trash2 />
                  遗忘
                </button>
              </div>
              {related.length > 0 && (
                <>
                  <h3>
                    <Link2 size={16} />
                    相关记忆
                  </h3>
                  {related.map((l) => (
                    <button className="line-link" key={l.id} onClick={() => setDetail(l.id)}>
                      {l.text}
                      <ChevronRight size={17} />
                    </button>
                  ))}
                </>
              )}
              {versions.length > 1 && (
                <>
                  <h3>
                    <History size={16} />
                    以前的版本
                  </h3>
                  {versions.slice(1).map((m) => (
                    <p className="fine" key={m.id}>
                      {when(m.created)} · {m.text}
                    </p>
                  ))}
                  {filter !== 'expired' && v.settings.memory && (
                    <button
                      className="text-btn"
                      onClick={async () => {
                        if (
                          await change((s) => {
                            rollback(s, found.id)
                          })
                        )
                          setDetail(undefined)
                      }}
                    >
                      <Undo2 size={16} />
                      恢复上一版
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </Sheet>
      )}
      {create && (
        <Sheet title="添加回答偏好" onClose={() => setCreate(false)}>
          <h3>应用场景</h3>
          <div className="chips wrap">
            {(Object.keys(topics) as Topic[]).map((t) => (
              <button
                key={t}
                className={topic === t ? 'selected' : ''}
                onClick={() => {
                  setTopic(t)
                  if (!supports(t, rule)) setRule('brief')
                }}
              >
                {topics[t]}
              </button>
            ))}
          </div>
          <h3>下次这样做</h3>
          {(Object.keys(habits) as Habit[])
            .filter((h) => supports(topic, h))
            .map((h) => (
              <button key={h} className="line-link" onClick={() => setRule(h)}>
                {habits[h].label}
                {rule === h && <Check size={18} />}
              </button>
            ))}
          <button
            className="primary"
            onClick={async () => {
              if (
                await change((s) => {
                  adapt(s, topic, rule, 'manual', Date.now())
                })
              ) {
                setCreate(false)
                setFilter('preference')
                setKeyword('')
                toast('下次同类问题将试用')
              }
            }}
          >
            开始试用
          </button>
        </Sheet>
      )}
      {focus && (
        <Sheet title={habits[focus.rule].label} onClose={() => setFocus(undefined)}>
          <p>
            {topics[focus.topic]} · {stages[focus.stage]}
          </p>
          <p className="fine">
            {habits[focus.rule].guide} {when(focus.created)} 开始，来源为
            {focus.evidence[0] === 'import'
              ? '记忆包'
              : focus.evidence[0] === 'manual'
                ? '手动设定'
                : focus.evidence.length > 1
                  ? '多次反馈归纳'
                  : '对话反馈'}
            。
          </p>
          <div className="action-row">
            {!history && (
              <>
                <button
                  onClick={() => {
                    void change((s) => {
                      const q = s.routines.find((t) => t.id === focus.id)
                      if (q)
                        q.stage =
                          q.stage === 'paused'
                            ? q.successes.length >= 2
                              ? 'active'
                              : 'trial'
                            : 'paused'
                    })
                    setFocus(undefined)
                  }}
                >
                  {focus.stage === 'paused' ? <Play /> : <Pause />}
                  {focus.stage === 'paused' ? '继续试用' : '暂停'}
                </button>
                <button
                  onClick={() => {
                    void change((s) => undoRoutine(s, focus.id))
                    setFocus(undefined)
                  }}
                >
                  <Undo2 />
                  回退
                </button>
              </>
            )}
            <button
              className="red"
              onClick={() => {
                void change((s) => forgetRoutine(s, focus.id))
                setFocus(undefined)
              }}
            >
              <Trash2 />
              移除
            </button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
