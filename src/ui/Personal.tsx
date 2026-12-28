import { availableEncoder } from '../core/semantic'
import { useState, useEffect, useMemo } from 'react'
import {
  Bookmark,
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
  Pause,
  Play,
  Pin,
  Link2,
} from 'lucide-react'
import { current, forget, learn, links, rollback, timeline, rankMemories } from '../core/memory'
import { adapt, forgetRoutine, habits, supports, topics, undoRoutine } from '../core/routines'
import type { Habit, Memory, NoteType, Routine, Topic } from '../core/state'
import { Empty, Sheet, Toggle, when, type Screen } from './kit'

const types = { profile: '个人信息', preference: '偏好', goal: '目标', fact: '事项' }
const origins = { manual: '手动添加', chat: '主动告知', confirmed: '确认保存', import: '记忆包' }
export function Memories({ v, change, toast }: Screen) {
  const [keyword, setKeyword] = useState('')
  const [filter, setFilter] = useState<NoteType | 'all' | 'expired'>('all')
  const [edit, setEdit] = useState<Memory | null | 'new'>(null)
  const [detail, setDetail] = useState<string>()
  const [text, setText] = useState('')
  const [until, setUntil] = useState('')
  const [kind, setKind] = useState<NoteType>('fact')
  const [remove, setRemove] = useState(false)
  const [semantic, setSemantic] = useState(!!availableEncoder())
  useEffect(() => {
    const ready = () => setSemantic(!!availableEncoder())
    window.addEventListener('mew-vectors', ready)
    ready()
    return () => window.removeEventListener('mew-vectors', ready)
  }, [])
  const relatedIds = useMemo(
    () => (keyword.trim() && semantic ? rankMemories(v, keyword, Date.now(), 8).map((n) => n.id) : []),
    [keyword, v, semantic],
  )
  const active = current(v)
  const found = v.memories.find((m) => m.id === detail)
  const visible = (
    filter === 'expired'
      ? v.memories.filter((m) => !m.ended && !!m.until && m.until <= Date.now())
      : active
  )
    .filter((m) => filter === 'all' || filter === 'expired' || m.type === filter)
    .filter((m) => m.text.toLowerCase().includes(keyword.toLowerCase()) || relatedIds.includes(m.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created - a.created)
  function start(item?: Memory) {
    setDetail(undefined)
    setRemove(false)
    setEdit(item ?? 'new')
    setText(item?.text ?? '')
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
        learn(s, text, Date.now(), 'manual', {
          type: kind,
          until: expires,
          replace: edit && edit !== 'new' ? edit.id : undefined,
        })
      })
    ) {
      setEdit(null)
      toast('已保存到本机')
    }
  }
  const related = detail ? links(v, detail) : []
  const versions = detail ? timeline(v, detail) : []
  return (
    <div className="page body-pad">
      <div className="panel">
        <Toggle
          label="长期记忆"
          hint={
            v.settings.memory
              ? semantic
                ? '本机语义检索 · 只保存你确认的信息'
                : '本机关键词检索 · 只保存你确认的信息'
              : '暂停读取与写入，已有内容保留'
          }
          checked={v.settings.memory}
          onChange={(on) =>
            void change((s) => {
              s.settings.memory = on
            })
          }
        />
      </div>
      <div className="section-title">
        <h2>
          记忆库 <small>{active.length}</small>
        </h2>
        <button className="text-btn" disabled={!v.settings.memory} onClick={() => start()}>
          <Plus size={17} /> 添加
        </button>
      </div>
      {!!v.memories.length && (
        <>
          <label className="search-field">
            <Search size={18} />
            <input
              aria-label="检索记忆"
              placeholder={semantic ? '搜索关键词或相近含义' : '查找关键词'}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </label>
          <div className="chips">
            {(['all', ...Object.keys(types), 'expired'] as (NoteType | 'all' | 'expired')[]).map(
              (key) => (
                <button
                  key={key}
                  className={filter === key ? 'selected' : ''}
                  onClick={() => setFilter(key)}
                >
                  {key === 'all' ? '全部' : key === 'expired' ? '已到期' : types[key]}
                </button>
              ),
            )}
          </div>
        </>
      )}
      {visible.length ? (
        visible.map((item) => (
          <button
            className="panel item"
            key={item.id}
            onClick={() => {
              setDetail(item.id)
              setRemove(false)
            }}
          >
            <div className="meta">
              <span className="tag">{types[item.type]}</span>
              {item.pinned && <Pin size={13} />}
              <span>{when(item.created)}</span>
              <ChevronRight size={16} />
            </div>
            <p>{item.text}</p>
            <small>
              {origins[item.source]}
              {item.until ? ' · ' + when(item.until) + ' 到期' : ''}
            </small>
          </button>
        ))
      ) : (
        <Empty icon={Bookmark} title={v.memories.length ? '没有匹配的记忆' : '你想让我记住什么？'}>
          {v.memories.length
            ? '试试其他分类或关键词。'
            : '在聊天里说“记住，我喜欢看科幻小说”，或在这里手动添加。'}
        </Empty>
      )}
      {edit && (
        <Sheet title={edit === 'new' ? '添加记忆' : '编辑记忆'} onClose={() => setEdit(null)}>
          <label className="form-line">
            内容
            <textarea
              placeholder="例如，我喜欢喝无糖拿铁"
              value={text}
              maxLength={320}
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
          <p className="note-body">{found.text}</p>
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
    </div>
  )
}

const stages = {
  trial: '试用中',
  active: '常用',
  paused: '已暂停',
  superseded: '被替代',
  reverted: '已回退',
}
export function Growth({ v, change, toast }: Screen) {
  const [focus, setFocus] = useState<Routine>()
  const [create, setCreate] = useState(false)
  const [topic, setTopic] = useState<Topic>('chat')
  const [rule, setRule] = useState<Habit>('brief')
  const [history, setHistory] = useState(false)
  const all = v.routines.filter((r) => history === ['superseded', 'reverted'].includes(r.stage))
  return (
    <div className="page body-pad">
      <div className="panel">
        <Toggle
          label="从反馈中学习"
          hint="根据你对不同回答的评价，试用合适的偏好"
          checked={v.settings.evolve}
          onChange={(value) =>
            void change((s) => {
              s.settings.evolve = value
            })
          }
        />
        <div className="workflow">
          {(['trial', 'active', 'paused'] as const).map((stage) => (
            <div key={stage}>
              <b>{v.routines.filter((r) => r.stage === stage).length}</b>
              <small>{stages[stage]}</small>
            </div>
          ))}
        </div>
      </div>
      <div className="section-title">
        <h2>我的习惯</h2>
        <button className="text-btn" disabled={!v.settings.evolve} onClick={() => setCreate(true)}>
          <Plus size={17} />
          添加习惯
        </button>
      </div>
      <div className="chips">
        <button className={!history ? 'selected' : ''} onClick={() => setHistory(false)}>
          当前
        </button>
        <button className={history ? 'selected' : ''} onClick={() => setHistory(true)}>
          历史版本
        </button>
      </div>
      {!all.length && (
        <Empty icon={Flower2} title={history ? '还没有历史版本' : '从一次反馈开始'}>
          {history
            ? '替换和回退的习惯会出现在这里。'
            : '点回答下方的「调整」，新偏好会先试用。再获得两次有效认可后转为常用。'}
        </Empty>
      )}
      {all.map((r) => (
        <button key={r.id} className="panel item" onClick={() => setFocus(r)}>
          <div className="meta">
            <span className="tag">{topics[r.topic]}</span>
            <span>{stages[r.stage]}</span>
            <ChevronRight size={16} />
          </div>
          <p>{habits[r.rule].label}</p>
          <small>{habits[r.rule].guide}</small>
          <div className="meter">
            <i style={{ width: Math.min(100, r.successes.length * 50) + '%' }} />
          </div>
          <span className="meta">
            {r.successes.length} 次有效认可 · {r.failures.length} 次退回
          </span>
        </button>
      ))}
      <div className="panel guide">
        <details className="growth-info">
          <summary>
            习惯怎样生效？
            <ChevronRight size={16} />
          </summary>
          <p>
            你可以主动设置偏好。两个不同问题上的好评也能让小喵发现相同的回答方式。新习惯先试用，再获得两次不同问题的有效认可才转为常用。点「不合适」可回退本次采用的习惯。
          </p>
          <p>本次要求优先。只调整有限的回答和检索策略，不能修改程序、付款或代你操作设备。</p>
        </details>
      </div>
      {create && (
        <Sheet title="添加习惯" onClose={() => setCreate(false)}>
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
                setHistory(false)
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
