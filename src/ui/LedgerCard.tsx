import { useState, type FormEvent } from 'react'
import { Check, ChevronRight, PenLine, Trash2, Wallet, X } from 'lucide-react'
import {
  CATEGORIES,
  KINDS,
  SOURCES,
  clean,
  localStamp,
  toFen,
  type Entry,
  type LedgerState,
} from '../ledger/ledger'
import { actions, writeLedger, type Editable, type LedgerPlan } from '../actions/ledger'
import { errorMessage, Sheet, type Toast } from './kit'

const money = (row: Entry) => (row.amountFen ? '¥' + (row.amountFen / 100).toFixed(2) : '待填写')
const label = (row: Entry) =>
  [money(row), row.merchant || '待补充商户', row.category, SOURCES[row.source]].join(' · ')
export function LedgerCard({
  plan,
  invoke,
  complete,
  toast,
}: {
  plan: LedgerPlan
  invoke: (op: string, payload?: unknown) => Promise<unknown>
  complete: (text: string, lastId?: string) => void
  toast: Toast
}) {
  const [index, setIndex] = useState<number | undefined>(
    plan.op !== 'list' && plan.rows.length === 1 ? 0 : undefined,
  )
  const [edit, setEdit] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [edited, setEdited] = useState<Editable>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  if (!plan.rows.length || plan.op === 'help') return null
  const list = plan.op === 'list'
  const original = index === undefined ? undefined : plan.rows[index]
  const candidate = original && { ...original, ...plan.patch, ...edited }
  const remove = plan.op === 'remove'
  const changed = plan.op === 'update' || (list && !!edited)
  const saveLabel = remove ? '确认删除' : changed ? '确认修改' : '确认记账'

  function revise(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!candidate) return
    const form = new FormData(event.currentTarget)
    try {
      const merchant = clean(form.get('merchant'))
      if (!merchant) throw Error('商户不能为空')
      const editTime = String(form.get('time')).replace('T', ' ')
      const data: Editable = {
        amountFen: toFen(String(form.get('amount'))),
        category: String(form.get('category')),
        source: (form.get('source') || candidate.source) as Entry['source'],
        kind: form.get('kind') as Entry['kind'],
        note: clean(form.get('note'), 240),
        occurredAt:
          candidate.occurredAt.slice(0, 16) === editTime ? candidate.occurredAt : localStamp(editTime),
        merchant,
      }
      writeLedger(list ? { ...plan, op: 'update' } : plan, index, data)
      setEdited(data)
      setError('')
      setEdit(false)
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  async function commit(deleting = false) {
    if (!candidate || busy || stale) return
    setBusy(true)
    setError('')
    try {
      const latest = (await invoke('read', {})) as LedgerState
      if (latest.version !== plan.expected) {
        setStale(true)
        throw Error('月簿刚刚有更新，请重新发送这条指令。')
      }
      const patch = writeLedger(
        list ? { ...plan, op: deleting ? 'remove' : 'update' } : plan,
        index,
        edited,
        latest,
      )
      await invoke('commit', patch)
      window.dispatchEvent(new Event('ledger-updated'))
      const status =
        remove || deleting
          ? '已从月簿删除'
          : patch.put?.[0]?.pending
            ? '可能重复，已加入待核对'
            : changed
              ? '已更新月簿'
              : '已记入月簿'
      complete(status + ' · ' + label(candidate), remove || deleting ? '' : candidate.id)
      toast(status)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  return (
    <section className="transaction-card" aria-label="核对账目">
      <div className="transaction-title">
        <Wallet size={17} />
        {actions[plan.op]}
        <small>仅在本机</small>
      </div>
      {!candidate ? (
        <>
          {list && <p className="fine">点选账目后可编辑或删除。</p>}
          {plan.rows.map((r, i) => (
            <button
              type="button"
              className="transaction-row"
              key={r.id}
              onClick={() => {
                setIndex(i)
                setEdited(undefined)
                setError('')
              }}
            >
              <span>
                {r.merchant}
                <small>
                  {r.occurredAt.slice(0, 16)} · {SOURCES[r.source]}
                </small>
              </span>
              <b>
                {money(r)}
                <small>{r.pending ? '待核对' : KINDS[r.kind]}</small>
              </b>
              <ChevronRight size={15} />
            </button>
          ))}
          {!!plan.more && <p className="fine">还有 {plan.more} 笔，请在月簿中查看或缩小范围。</p>}
        </>
      ) : (
        <>
          <div className="transaction-amount">
            <strong>{money(candidate)}</strong>
            <span>{candidate.merchant || '待补充商户'}</span>
          </div>
          <p>
            {KINDS[candidate.kind]} · {SOURCES[candidate.source]} · {candidate.category}
          </p>
          <small>
            {candidate.occurredAt.slice(0, 16)}
            {candidate.note ? ' · ' + candidate.note : ''}
          </small>
          {changed && original && (
            <p className="fine">
              原记录 · {label(original)} {original.note}
            </p>
          )}
          {plan.hint && <p className="fine">{plan.hint}</p>}
          {candidate.pending ? (
            <p className="notice">这笔账需要先在月簿中核对。</p>
          ) : (
            <div className="task-controls">
              {!remove && (
                <button className="soft-btn" disabled={busy || stale} onClick={() => setEdit(true)}>
                  <PenLine size={15} />
                  编辑
                </button>
              )}
              {list && !edited ? (
                <button
                  className="soft-btn red"
                  disabled={busy || stale}
                  onClick={() => setConfirm(true)}
                >
                  <Trash2 size={15} />
                  删除这笔
                </button>
              ) : (
                <button
                  className={remove ? 'primary danger' : 'primary'}
                  disabled={busy || stale || (!remove && (!candidate.amountFen || !candidate.merchant))}
                  onClick={() => (remove ? setConfirm(true) : void commit())}
                >
                  {remove ? <Trash2 size={16} /> : <Check size={16} />}
                  {busy ? '保存中…' : remove ? '删除这笔' : saveLabel}
                </button>
              )}
            </div>
          )}
          {(list || plan.rows.length > 1) && (
            <button
              className="text-btn"
              onClick={() => {
                setIndex(undefined)
                setEdited(undefined)
              }}
              disabled={busy}
            >
              {list ? '返回明细' : '重新选择'}
            </button>
          )}
        </>
      )}
      {!list && (
        <button
          className="text-btn dismiss-draft"
          onClick={() => complete('已取消，月簿没有变化。')}
          disabled={busy}
        >
          <X size={14} />
          取消操作
        </button>
      )}
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {candidate && confirm && (
        <Sheet title="从月簿中删除这笔？" onClose={() => setConfirm(false)}>
          <p>{label(candidate)}</p>
          <p className="fine">{candidate.occurredAt}。只删除本机记录，不影响支付账户。</p>
          <button className="primary danger" disabled={busy} onClick={() => void commit(true)}>
            确认删除
          </button>
        </Sheet>
      )}
      {candidate && edit && (
        <Sheet title="编辑账目草稿" onClose={() => setEdit(false)}>
          <form className="device-fields" onSubmit={revise}>
            <label className="form-line">
              金额（元）
              <input
                name="amount"
                inputMode="decimal"
                placeholder="0.00"
                required
                defaultValue={candidate.amountFen ? (candidate.amountFen / 100).toFixed(2) : ''}
              />
            </label>
            <label className="form-line">
              商户或对象
              <input name="merchant" required maxLength={120} defaultValue={candidate.merchant} />
            </label>
            <div className="field-pair">
              <label className="form-line">
                类型
                <select name="kind" defaultValue={candidate.kind}>
                  {Object.entries(KINDS).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-line">
                渠道
                <select
                  name="source"
                  defaultValue={candidate.source}
                  disabled={candidate.origin !== 'manual'}
                >
                  {Object.entries(SOURCES).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="form-line">
              分类
              <select name="category" defaultValue={candidate.category}>
                {CATEGORIES.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="form-line">
              交易时间
              <input
                name="time"
                type="datetime-local"
                required
                defaultValue={candidate.occurredAt.slice(0, 16).replace(' ', 'T')}
              />
            </label>
            <label className="form-line">
              备注
              <input name="note" maxLength={240} defaultValue={candidate.note} />
            </label>
            <button type="submit" className="primary">
              更新草稿
            </button>
          </form>
        </Sheet>
      )}
    </section>
  )
}
