import { saveDocument } from '../ui/saveDocument'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  BookOpen,
  Bus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CreditCard,
  Ellipsis,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderOpen,
  Gift,
  Heart,
  Home,
  Landmark,
  MessageCircle,
  Music,
  Pencil,
  Plane,
  Plus,
  ReceiptText,
  Search,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Trash2,
  Utensils,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  CATEGORIES,
  KINDS,
  REASONS,
  SOURCES,
  backup,
  categorize,
  clean,
  csvExport,
  id,
  localStamp,
  mergeDuplicate,
  nowLocal,
  planBatch,
  restore,
  summarize,
  toFen,
} from './ledger'
import type { Entry, Kind, LedgerState, Source } from './ledger'
import { initialDraft, isLedgerAction } from './engine'
import { parseFile } from './bills'
import type { BillReport } from './bills'
import { nativeLedger } from './android-bridge'
import type { NativeStatus } from './android-bridge'
import license from './fflate-license.txt?raw'
import { MonthChart, CategoryBars } from './MonthChart'
import type { PaymentHint } from './android-bridge'
import { hintEntry, paymentState } from './paymentHints'
import './ledger.css'

export interface LedgerPageProps {
  invoke: (op: string, payload?: unknown) => Promise<unknown>
  initialText?: string
}
type Tab = '概览' | '明细' | '待核对' | '更多'
type Panel =
  | 'add'
  | 'edit'
  | 'details'
  | 'review'
  | 'delete'
  | 'calendar'
  | 'import'
  | 'preview'
  | 'restore'
  | 'clear'
  | 'privacy'
  | 'capture'
  | 'classes'
const tabs: Tab[] = ['概览', '明细', '待核对', '更多']
const labels: Record<Panel, string> = {
  add: '记一笔',
  edit: '编辑账目',
  details: '账目详情',
  review: '核对用途',
  delete: '删除账目',
  calendar: '选择月份',
  import: '导入账单',
  preview: '核对账单',
  restore: '恢复备份',
  clear: '清空账本',
  privacy: '数据与统计',
  capture: '支付通知',
  classes: '支出分类',
}
const pictures: Record<string, LucideIcon> = {
  餐饮: Utensils,
  交通: Bus,
  购物: ShoppingBag,
  生活: Gift,
  住房: Home,
  娱乐: Music,
  医疗: Heart,
  学习: BookOpen,
  人情: Heart,
  旅行: Plane,
  其他: Ellipsis,
  wechat: MessageCircle,
  alipay: Landmark,
  cash: Banknote,
  card: CreditCard,
}
const colors = [
  '#535ab4',
  '#189682',
  '#8087d6',
  '#45b49f',
  '#383f88',
  '#106554',
  '#9da6e6',
  '#8ccfbe',
  '#6b73af',
  '#2a8274',
  '#565e7d',
]
const origin: Record<Entry['origin'], string> = {
  manual: '手记',
  notification: '通知',
  bill: '账单',
}
const amount = (n: number) =>
  (Math.abs(n) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
const currentMonth = () => nowLocal().slice(0, 7)
const monthLabel = (v: string) => v.slice(0, 4) + ' 年 ' + Number(v.slice(5)) + ' 月'
const iconTint: Record<string, string> = {
  餐饮: '#5257b0',
  交通: '#116f67',
  娱乐: '#6964be',
  购物: '#16816b',
  wechat: '#1f865c',
  alipay: '#5358be',
}
function Badge({
  name,
  icon: Icon = pictures[name] || ReceiptText,
}: {
  name: string
  icon?: LucideIcon
}) {
  const color = iconTint[name] || '#565cb9'
  return (
    <span className="ml-badge" style={{ background: color + '15', color }}>
      <Icon size={19} aria-hidden />
    </span>
  )
}
function Action({
  name,
  icon,
  title,
  note,
  run,
  danger = false,
}: {
  name: string
  icon?: LucideIcon
  title: string
  note: string
  run: () => void
  danger?: boolean
}) {
  return (
    <button type="button" className="ml-line" aria-label={title} onClick={run}>
      <Badge name={name} icon={icon} />
      <span className="ml-description">
        <strong className={danger ? 'ml-red' : ''}>{title}</strong>
        <small>{note}</small>
      </span>
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}
function PanelDialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="ml-sheet"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      aria-labelledby="ml-heading"
    >
      <div className="ml-dialog-head">
        <h2 id="ml-heading">{title}</h2>
        <button type="button" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="ml-dialog-body">{children}</div>
    </dialog>
  )
}
export function LedgerPage({ invoke, initialText }: LedgerPageProps) {
  const [state, setState] = useState<LedgerState>({ version: 0, rows: [] })
  const [month, setMonth] = useState(currentMonth)
  const [loaded, setLoaded] = useState(false)
  const [prefill, setPrefill] = useState('')
  const [tab, setTab] = useState<Tab>('概览')
  const [panel, setPanel] = useState<Panel | null>(null)
  const [entryId, setEntryId] = useState('')
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const [group, setGroup] = useState('')
  const [type, setType] = useState('')
  const [limit, setLimit] = useState(60)
  const [hidden, setHidden] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<NativeStatus>()
  const [supplement, setSupplement] = useState<PaymentHint>()
  const [preview, setPreview] = useState<BillReport>()
  const [restoreData, setRestoreData] = useState<{ text: string; count: number }>()
  const root = useRef<HTMLDivElement>(null)
  const bill = useRef<HTMLInputElement>(null),
    jsonFile = useRef<HTMLInputElement>(null)
  const action = useRef(invoke)
  action.current = invoke
  const editing = useRef(0)
  const started = useRef(false),
    opened = useRef(''),
    pending = useRef(false),
    fileVersion = useRef(0)
  const close = useCallback(() => {
    fileVersion.current++
    setPanel(null)
    setPreview(undefined)
    setRestoreData(undefined)
    setFailure('')
    setEntryId('')
    setSupplement(undefined)
  }, [])
  const refresh = useCallback(async () => {
    const result = (await action.current('read', {})) as LedgerState
    setState((previous) => (result.version >= previous.version ? result : previous))
    setLoaded(true)
    if (!started.current) {
      started.current = true
      if (result.rows.length) setMonth(result.rows[0].occurredAt.slice(0, 7))
    }
    if (nativeLedger.available) setStatus(await nativeLedger.status())
  }, [])
  const run = useCallback(
    async (fn: () => Promise<void>) => {
      if (pending.current) return
      pending.current = true
      setBusy(true)
      setFailure('')
      try {
        await fn()
      } catch (error) {
        setFailure(error instanceof Error ? error.message : '操作未完成，请重试')
        try {
          await refresh()
        } catch {
          /* 保留原始错误提示 */
        }
      } finally {
        pending.current = false
        setBusy(false)
      }
    },
    [refresh],
  )

  useEffect(() => {
    const reload = () => {
      void refresh().catch(() => setFailure('无法读取账本，请检查本机存储'))
    }
    reload()
    const visible = () => {
      if (!document.hidden) reload()
    }
    window.addEventListener('ledger-updated', reload)
    window.addEventListener('ledger-notifications', visible)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.removeEventListener('ledger-updated', reload)
      window.removeEventListener('ledger-notifications', visible)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])
  useEffect(() => {
    if (loaded && initialText && isLedgerAction(initialText) && opened.current !== initialText) {
      opened.current = initialText
      editing.current = state.version
      setPrefill(initialText)
      setEntryId('')
      setPanel('add')
    }
  }, [initialText, loaded, state.version])
  useEffect(() => {
    const back = (event: Event) => {
      if (panel) {
        event.preventDefault()
        close()
      } else if (tab !== '概览') {
        event.preventDefault()
        setTab('概览')
      }
    }
    window.addEventListener('mew-back', back)
    return () => window.removeEventListener('mew-back', back)
  }, [panel, tab, close])
  useEffect(() => {
    if (!feedback) return
    const token = setTimeout(() => setFeedback(''), 2800)
    return () => clearTimeout(token)
  }, [feedback])

  function open(value: Panel, row?: Entry) {
    setFailure('')
    setFeedback('')
    editing.current = state.version
    setEntryId(row?.id || '')
    setPanel(value)
  }
  function go(value: Tab) {
    close()
    setTab(value)
    setLimit(60)
    setChannel('')
    setGroup('')
    setType('')
    setQuery('')
    root.current?.scrollTo({ top: 0 })
  }
  function chooseMonth(value: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < '1900-01' || value > '9999-12') return
    setMonth(value)
    setLimit(60)
    close()
  }
  function shift(offset: number) {
    const stamp = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + offset, 1))
    chooseMonth(stamp.toISOString().slice(0, 7))
  }
  async function save(op: string, data: Record<string, unknown>, message: string) {
    const next = (await action.current(op, { ...data, expected: editing.current })) as LedgerState
    setState(next)
    close()
    setFeedback(message)
  }

  const { rows } = state
  const monthly = useMemo(() => rows.filter((e) => e.occurredAt.startsWith(month + '-')), [rows, month])
  const summary = useMemo(() => summarize(monthly, month), [monthly, month])
  const checking = useMemo(() => rows.filter((r) => !!r.pending), [rows])
  const current = rows.find((r) => r.id === entryId)
  const plan = useMemo(() => (preview ? planBatch(rows, preview.rows) : null), [preview, rows])
  const selected = useMemo(() => {
    const key = query.trim().toLocaleLowerCase()
    return monthly.filter(
      (r) =>
        (!channel || channel === r.source) &&
        (!group || group === r.category) &&
        (!type || (type === 'pending' ? r.pending : !r.pending && type === r.kind)) &&
        (!key || [r.merchant, r.description, r.note].some((s) => s.toLocaleLowerCase().includes(key))),
    )
  }, [monthly, channel, group, type, query])
  const money = (c: number) => (hidden ? '••••' : (c < 0 ? '−' : '') + '¥' + amount(c))
  const draft = useMemo(() => initialDraft(prefill), [prefill])
  const date =
    current?.occurredAt.slice(0, 10) ||
    supplement?.occurredAt.slice(0, 10) ||
    (prefill ? draft.day : month === currentMonth() ? nowLocal().slice(0, 10) : month + '-01')
  const time =
    current?.occurredAt.slice(11, 16) || supplement?.occurredAt.slice(11, 16) || nowLocal().slice(11, 16)
  const preset = prefill && panel === 'add' ? draft : undefined
  function supplementPayment(hint?: PaymentHint, channel: 'wechat' | 'alipay' = 'wechat') {
    close()
    setSupplement(hint)
    setPrefill(hint ? '' : channel === 'wechat' ? '记一笔微信' : '记一笔支付宝')
    open('add')
  }
  function add() {
    setSupplement(undefined)
    setPrefill('')
    open('add')
  }
  function saveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void run(async () => {
      const merchant = clean(data.get('merchant'))
      if (!merchant) throw new Error('请填写商户或对象')
      if (panel === 'edit' && !current) throw new Error('原记录已变化，请重新打开')
      const stamp = data.get('day') + ' ' + data.get('time')
      const row: Entry = {
        id: current?.id || id(),
        origin: current?.origin || 'manual',
        amountFen: toFen(String(data.get('amount'))),
        occurredAt: localStamp(current?.occurredAt.slice(0, 16) === stamp ? current.occurredAt : stamp),
        merchant,
        kind: data.get('kind') as Kind,
        description: current?.description || '',
        category: String(data.get('category') || categorize(merchant)),
        source: (data.get('source') || current?.source || supplement?.source) as Source,
        note: clean(data.get('note'), 240),
        keys: current?.keys || [],
        pending: '',
      }
      const record = current
        ? row
        : supplement
          ? await hintEntry(row, supplement, rows)
          : planBatch(rows, [row]).add[0]
      if (!record) throw Error('这条记录已存在。')
      await save('commit', { put: [record] }, record.pending ? '可能重复，已加入待核对' : '账目已保存')
      if (supplement) {
        try {
          await nativeLedger.dismissHint(supplement.id)
          await refresh()
        } catch {
          setFeedback('已记账，提醒暂未移除，不要重复补记。')
        }
      }
      setMonth(record.occurredAt.slice(0, 7))
      if (!current) go('概览')
    })
  }
  function chooseFile(e: ChangeEvent<HTMLInputElement>, restoreMode: boolean) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const marker = ++fileVersion.current
    void run(async () => {
      if (restoreMode) {
        if (file.size > 80 * 1024 * 1024) throw new Error('备份文件过大')
        const text = await file.text(),
          count = restore(text).length
        if (marker !== fileVersion.current) return
        if (!count) throw new Error('备份中没有记录')
        setRestoreData({ text, count })
        open('restore')
      } else {
        const result = await parseFile(file)
        if (marker !== fileVersion.current) return
        planBatch(rows, result.rows)
        setPreview(result)
        open('preview')
      }
    })
  }

  function list(entries: Entry[], onlyRecent = false) {
    return entries.slice(0, onlyRecent ? 4 : limit).map((r) => (
      <button
        type="button"
        key={r.id}
        className="ml-line"
        onClick={() => open(r.pending ? 'review' : 'details', r)}
      >
        <Badge name={r.category} />
        <span className="ml-description">
          <strong>{r.merchant}</strong>
          <small>
            {r.pending ? REASONS[r.pending] : r.category} · {SOURCES[r.source]} ·{' '}
            {r.occurredAt.slice(5, 10)}
          </small>
        </span>
        <span
          className={
            r.pending
              ? 'ml-amber'
              : r.kind === 'refund' || r.kind === 'income'
                ? 'ml-green'
                : 'ml-amount'
          }
        >
          {!hidden &&
            !r.pending &&
            (r.kind === 'expense' ? '−' : r.kind === 'refund' || r.kind === 'income' ? '+' : '')}
          {money(r.amountFen)}
          <small>{r.pending ? '待核对' : KINDS[r.kind]}</small>
        </span>
      </button>
    ))
  }
  const nativeNote = nativeLedger.available ? paymentState(status) : '网页和 iPhone 可导入账单'
  const hints = status?.hints ?? []
  const missing = status?.hintCount ?? hints.length
  const todo = checking.length + missing
  const masked = status?.wechatMasked || status?.alipayMasked
  const lastReason = {
    record: '已识别交易',
    review: '已放入待核对',
    hint: '金额不可见',
    '': '尚无可识别提醒',
  }[status?.lastReason || '']
  const missedCard =
    missing > 0 ? (
      <section className="ml-card ml-hints">
        {title('待补记 · ' + missing)}
        <p className="ml-muted">收到了支付提醒，但没有金额。确认实际消费后再补记。</p>
        {hints.map((h) => (
          <div className="ml-hint-row" key={h.id}>
            <div>
              <b>{SOURCES[h.source]}</b>
              <small>{h.occurredAt.slice(0, 16)}</small>
            </div>
            <button
              disabled={busy}
              className="ml-dismiss"
              onClick={() =>
                void run(async () => {
                  await nativeLedger.dismissHint(h.id)
                  await refresh()
                })
              }
            >
              忽略
            </button>
            <button disabled={busy} className="ml-fill" onClick={() => supplementPayment(h)}>
              补记
            </button>
          </div>
        ))}
        {missing > hints.length && <p className="ml-muted">处理上面的提醒后会显示更早的记录。</p>}
      </section>
    ) : null
  function title(label: string, link?: string, fn?: () => void) {
    return (
      <div className="ml-title">
        <h3>{label}</h3>
        {link && (
          <button type="button" onClick={fn}>
            {link}
            <ChevronRight size={14} />
          </button>
        )}
      </div>
    )
  }
  function selectCategory(name: string) {
    go('明细')
    setGroup(name)
    setType('expense')
  }
  const help = (
    <p className="ml-note">
      仅在本机处理。勿上传验证码、账号密码、压缩包或交易证明 PDF。请自行解压邮件附件，再选择 CSV 或 XLSX
      明细。
    </p>
  )
  const totals = summary.categories
  const userChoices = Object.entries(SOURCES).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ))
  const categoryChoices = CATEGORIES.map((k) => <option key={k}>{k}</option>)
  const kindChoices = Object.entries(KINDS).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ))
  function selectClassification(next: Kind) {
    if (!current) return
    const entry = { ...current, kind: next, pending: '' }
    delete entry.candidates
    void run(() => save('commit', { put: [entry] }, '已记为' + KINDS[next]))
  }
  function merge(target: string) {
    void run(async () => {
      const merged = mergeDuplicate(rows, entryId, target)
      const prior = new Map(rows.map((item) => [item.id, item]))
      await save(
        'commit',
        { remove: [entryId], put: merged.filter((r) => r !== prior.get(r.id)) },
        '已保留原记录并合并标识',
      )
    })
  }
  function sendFile(csv: boolean) {
    void run(async () => {
      const data = csv ? monthly : rows
      if (!data.length) throw new Error('当前没有可导出的账目')
      await saveDocument(
        csv ? 'mewPA-' + month + '.csv' : 'mewPA-ledger-' + nowLocal().slice(0, 10) + '.json',
        csv ? csvExport(data) : backup(data),
        csv ? 'text/csv' : 'application/json',
      )
    })
  }
  const showMonth = tab === '概览' || tab === '明细'
  return (
    <div className="ml-page" ref={root}>
      <input
        type="file"
        hidden
        data-ledger-file="bill"
        ref={bill}
        accept=".csv,.xlsx,.zip"
        onChange={(e) => chooseFile(e, false)}
      />
      <input
        type="file"
        hidden
        data-ledger-file="backup"
        ref={jsonFile}
        accept=".json,application/json"
        onChange={(e) => chooseFile(e, true)}
      />
      <div className="ml-tabs">
        {tabs.map((t) => (
          <button type="button" key={t} aria-label={t} aria-pressed={tab === t} onClick={() => go(t)}>
            {t}
            {t === '待核对' && todo > 0 && <span>{todo > 99 ? '99+' : todo}</span>}
          </button>
        ))}
      </div>
      {showMonth && (
        <div className="ml-month">
          <button type="button" aria-label="上个月" onClick={() => shift(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" onClick={() => open('calendar')}>
            <CalendarDays size={16} />
            {monthLabel(month)}
          </button>
          <button type="button" aria-label="下个月" onClick={() => shift(1)}>
            <ChevronRight size={18} />
          </button>
          {month !== currentMonth() && (
            <button type="button" className="ml-now" onClick={() => chooseMonth(currentMonth())}>
              本月
            </button>
          )}
        </div>
      )}
      {!panel && failure && (
        <p className="ml-alert" role="alert">
          {failure}
          <button onClick={() => void run(refresh)}>刷新</button>
        </p>
      )}
      {!panel && feedback && (
        <p className="ml-toast" role="status">
          {feedback}
        </p>
      )}
      {tab === '概览' && (
        <>
          <section className="ml-hero">
            <button
              type="button"
              className="ml-privacy"
              onClick={() => setHidden(!hidden)}
              aria-label={hidden ? '显示金额' : '隐藏金额'}
            >
              本月净支出{hidden ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
            <div className={'ml-net ' + (String(Math.abs(summary.net)).length >= 8 ? 'ml-long' : '')}>
              {hidden ? '••••••' : money(summary.net)}
            </div>
            <MonthChart key={month} month={month} daily={summary.daily} hidden={hidden} />
            <div className="ml-stats">
              <span>
                消费支出<b>{money(summary.gross)}</b>
              </span>
              <span>
                退款到账<b>{money(summary.refunds)}</b>
              </span>
              <span>
                支出笔数<b>{summary.count} 笔</b>
              </span>
            </div>
          </section>
          <div className="ml-pair">
            <button type="button" className="ml-soft" onClick={() => open('import')}>
              <ArrowDownToLine size={17} />
              导入账单
            </button>
            <button type="button" className="ml-primary" onClick={add}>
              <Plus size={19} />
              记一笔
            </button>
          </div>
          {checking.length > 0 && (
            <button className="ml-notice" onClick={() => go('待核对')}>
              <CircleHelp size={16} />
              {checking.length} 笔交易待核对，暂未计入
              <ChevronRight size={16} />
            </button>
          )}
          {missing > 0 && (
            <button className="ml-notice ml-hint-notice" onClick={() => go('待核对')}>
              <CircleHelp size={16} />
              {missing} 条付款提示缺少金额 · 去补记
              <ChevronRight size={16} />
            </button>
          )}
          {nativeLedger.available && (
            <section className="ml-card ml-tight">
              <Action
                name="capture"
                icon={Smartphone}
                title="支付通知记账"
                note={nativeNote}
                run={() => open('capture')}
              />
              {masked && (
                <div className="ml-masked">
                  <p>部分通知只显示“收到一条消息”，无法判断是否付款。可以补记或导入账单。</p>
                  <div>
                    <button
                      type="button"
                      className="ml-fill"
                      onClick={() =>
                        supplementPayment(undefined, status?.wechatMasked ? 'wechat' : 'alipay')
                      }
                    >
                      手动补记
                    </button>
                    <button type="button" className="ml-fill" onClick={() => open('import')}>
                      导入账单
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
          {!monthly.length ? (
            <section className="ml-card">
              {title(rows.length ? '当月还没有记录' : '把常用渠道放在一起')}
              <p className="ml-muted">导入支付应用的个人对账文件，确认后入账。</p>
              <Action
                name="wechat"
                title="微信支付"
                note="支持 XLSX、CSV 账单"
                run={() => open('import')}
              />
              <Action name="alipay" title="支付宝" note="支持 CSV 账单" run={() => open('import')} />
            </section>
          ) : (
            <>
              {summary.gross > 0 && (
                <section className="ml-card">
                  {title('支出构成', '全部分类', () => open('classes'))}
                  <div className="ml-composition">
                    <CategoryBars totals={totals} colors={colors} hidden={hidden} />
                    <div>
                      {totals.slice(0, 6).map((c, i) => (
                        <button
                          className="ml-legend"
                          key={c.category}
                          onClick={() => selectCategory(c.category)}
                        >
                          <i style={{ backgroundColor: colors[i] }} />
                          {c.category}
                          <strong>{money(c.amount)}</strong>
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              )}
              <section className="ml-card">
                {title('最近明细', '查看全部', () => go('明细'))}
                {list(monthly, true)}
              </section>
              {summary.gross > 0 && (
                <section className="ml-card">
                  {title('支付渠道')}
                  {Object.entries(summary.channels).map(([source, n]) => (
                    <Action
                      key={source}
                      name={source}
                      title={SOURCES[source as Source]}
                      note={
                        hidden ? '••••' : money(n) + ' · ' + ((n * 100) / summary.gross).toFixed(1) + '%'
                      }
                      run={() => {
                        go('明细')
                        setChannel(source)
                        setType('expense')
                      }}
                    />
                  ))}
                </section>
              )}
            </>
          )}
          <button className="ml-caption" type="button" onClick={() => open('privacy')}>
            <ShieldCheck size={15} />
            账目仅保存在本机
          </button>
        </>
      )}
      {tab === '明细' && (
        <section className="ml-card">
          <label className="ml-search">
            <Search size={17} />
            <input
              type="search"
              placeholder="搜索商户、商品和备注"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="ml-filters">
            <select aria-label="支付渠道" value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">全部渠道</option>
              {userChoices}
            </select>
            <select aria-label="消费分类" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">全部分类</option>
              {categoryChoices}
            </select>
            <select aria-label="类型" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">全部类型</option>
              {kindChoices}
              <option value="pending">待核对</option>
            </select>
          </div>
          {title('共 ' + selected.length + ' 笔', '记一笔', add)}
          {selected.length ? (
            list(selected)
          ) : (
            <p className="ml-muted">未找到记录，可更换月份或筛选条件。</p>
          )}
          {selected.length > limit && (
            <button className="ml-link" onClick={() => setLimit(limit + 60)}>
              加载更多
            </button>
          )}
        </section>
      )}
      {tab === '待核对' && missedCard}
      {tab === '待核对' && (checking.length > 0 || !missing) && (
        <section className="ml-card">
          {title('待核对交易 · ' + checking.length + ' 笔')}
          <p className="ml-muted">
            转账、疑似重复和状态不明的记录需逐笔确认。确认后将更新交易所在月份。
          </p>
          {checking.length ? (
            list(checking)
          ) : (
            <div className="ml-blank">
              <CircleCheck size={33} />
              已全部核对
            </div>
          )}
          {checking.length > limit && (
            <button className="ml-link" onClick={() => setLimit(limit + 60)}>
              加载更多
            </button>
          )}
        </section>
      )}
      {tab === '更多' && (
        <>
          <section className="ml-card">
            {title('账单来源')}
            <Action
              name="capture"
              icon={Smartphone}
              title="支付通知记账"
              note={nativeNote}
              run={() => open('capture')}
            />
            <Action
              name="bill"
              icon={FileSpreadsheet}
              title="导入账单"
              note="微信支付与支付宝的对账文件"
              run={() => open('import')}
            />
          </section>
          <section className="ml-card">
            {title('本机数据 · ' + rows.length + ' 笔')}
            <Action
              name="backup"
              icon={ArrowUpFromLine}
              title="备份账本"
              note="全部记录 · 明文 JSON，妥善保管"
              run={() => sendFile(false)}
            />
            <Action
              name="restore"
              icon={FolderOpen}
              title="从备份恢复"
              note="兼容旧版月簿，确认后替换"
              run={() => jsonFile.current?.click()}
            />
            <Action
              name="export"
              icon={FileSpreadsheet}
              title="导出本月明细"
              note={monthLabel(month) + ' · CSV'}
              run={() => sendFile(true)}
            />
            <Action
              name="privacy"
              icon={ShieldCheck}
              title="数据与统计"
              note="计入口径、隐私与核对规则"
              run={() => open('privacy')}
            />
            <Action
              name="clear"
              icon={Trash2}
              title="清空账本"
              note="删除月簿与通知暂存，停止采集"
              danger
              run={() => open('clear')}
            />
          </section>
        </>
      )}
      {panel && (
        <PanelDialog key={panel} title={labels[panel]} onClose={close}>
          {failure && (
            <p className="ml-alert" role="alert">
              {failure}
            </p>
          )}
          {busy && (
            <p className="ml-muted" role="status">
              正在本机处理…
            </p>
          )}

          {(panel === 'add' || panel === 'edit') && (
            <form onSubmit={saveEditor}>
              {supplement && <p className="ml-note">请根据支付凭证填写金额，核对商户、日期和类型。</p>}
              <div className="ml-pair">
                <label>
                  类型
                  <select name="kind" defaultValue={current?.kind || preset?.kind || 'expense'}>
                    {kindChoices}
                  </select>
                </label>
                <label>
                  渠道
                  <select
                    name="source"
                    disabled={!!supplement || (!!current && current.origin !== 'manual')}
                    defaultValue={current?.source || supplement?.source || preset?.source || 'wechat'}
                  >
                    {userChoices}
                  </select>
                </label>
              </div>
              <label>
                金额（元）
                <input
                  name="amount"
                  className="ml-currency"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  placeholder="0.00"
                  defaultValue={current ? (current.amountFen / 100).toFixed(2) : preset?.amount}
                />
              </label>
              <label>
                商户或对象
                <input
                  required
                  name="merchant"
                  maxLength={120}
                  defaultValue={
                    current?.merchant ||
                    preset?.merchant ||
                    (supplement ? SOURCES[supplement.source] : undefined)
                  }
                  placeholder="例如 午餐"
                />
              </label>
              <div className="ml-pair">
                <label>
                  日期
                  <input
                    name="day"
                    type="date"
                    defaultValue={date}
                    min="1900-01-01"
                    max="9999-12-31"
                    required
                  />
                </label>
                <label>
                  时间
                  <input name="time" type="time" defaultValue={time} required />
                </label>
              </div>
              <label>
                分类
                <select name="category" defaultValue={current?.category || preset?.category || ''}>
                  <option value="">按商户自动分类</option>
                  {categoryChoices}
                </select>
              </label>
              <label>
                备注
                <input name="note" maxLength={240} defaultValue={current?.note} placeholder="可选" />
              </label>
              <p className="ml-muted">
                请核对日期、金额与用途。“转账”只作往来记录，购买商品请选择“支出”。
              </p>
              <button type="submit" className="ml-primary" disabled={busy}>
                保存账目
              </button>
            </form>
          )}
          {(panel === 'details' || panel === 'review') && current && (
            <>
              <div className="ml-focus">
                <Badge name={current.category} />
                <strong>{current.merchant}</strong>
                <b>{money(current.amountFen)}</b>
              </div>
              <dl>
                {[
                  ['类别', KINDS[current.kind] + ' · ' + current.category],
                  ['渠道', SOURCES[current.source] + ' · ' + origin[current.origin]],
                  ['时间', current.occurredAt],
                  ['商品', current.description],
                  ['备注', current.note],
                ]
                  .filter(([, v]) => v)
                  .map(([n, v]) => (
                    <div key={n}>
                      <dt>{n}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </dl>
              {current.pending && (
                <>
                  <p className="ml-note">
                    {REASONS[current.pending]}。
                    {current.pending === 'duplicate'
                      ? '与已有记录相近。如为同一笔请合并，保留已有记录并合并交易标识。'
                      : current.pending === 'status'
                        ? '请核实原消费和退款是否均已入账，避免重复冲减。'
                        : '转账购物可计入支出，个人往来可记为转账。'}
                  </p>
                  {current.candidates?.map((key) => {
                    const r = rows.find((v) => v.id === key)
                    return r ? (
                      <Action
                        key={key}
                        name={r.category}
                        title={'合并到 ' + r.merchant}
                        note={r.occurredAt + ' · ' + money(r.amountFen)}
                        run={() => merge(key)}
                      />
                    ) : null
                  })}
                  <div className="ml-pair">
                    <button
                      type="button"
                      className="ml-primary"
                      onClick={() => selectClassification('expense')}
                    >
                      计入支出
                    </button>
                    <button
                      type="button"
                      className="ml-soft"
                      onClick={() => selectClassification('transfer')}
                    >
                      记为转账
                    </button>
                  </div>
                  <div className="ml-pair">
                    <button
                      type="button"
                      className="ml-soft"
                      onClick={() => selectClassification('refund')}
                    >
                      退款到账
                    </button>
                    <button
                      type="button"
                      className="ml-soft"
                      onClick={() => selectClassification('ignored')}
                    >
                      不计入
                    </button>
                  </div>
                </>
              )}
              <div className="ml-pair">
                <button type="button" className="ml-link ml-red" onClick={() => open('delete', current)}>
                  <Trash2 size={16} />
                  删除
                </button>
                <button type="button" className="ml-link" onClick={() => open('edit', current)}>
                  <Pencil size={16} />
                  编辑
                </button>
              </div>
            </>
          )}
          {panel === 'delete' && current && (
            <>
              <p className="ml-note">
                将删除 {current.merchant} 的 {money(current.amountFen)} 记录。再次导入时可能重新添加。
              </p>
              <button
                type="button"
                className="ml-danger"
                disabled={busy}
                onClick={() => void run(() => save('commit', { remove: [entryId] }, '已删除'))}
              >
                确认删除
              </button>
            </>
          )}
          {panel === 'calendar' && (
            <>
              <label>
                选择年月
                <input
                  type="month"
                  value={month}
                  onChange={(e) => chooseMonth(e.target.value)}
                  min="1900-01"
                  max="9999-12"
                />
              </label>
              <div className="ml-choices">
                {[...new Set([currentMonth(), ...rows.map((r) => r.occurredAt.slice(0, 7))])]
                  .slice(0, 18)
                  .map((m) => (
                    <button type="button" key={m} className="ml-soft" onClick={() => chooseMonth(m)}>
                      {monthLabel(m)}
                    </button>
                  ))}
              </div>
            </>
          )}
          {panel === 'classes' &&
            totals.map((c) => (
              <Action
                key={c.category}
                name={c.category}
                title={c.category}
                note={money(c.amount) + ' · ' + ((c.amount * 100) / summary.gross).toFixed(1) + '%'}
                run={() => selectCategory(c.category)}
              />
            ))}
          {panel === 'import' && (
            <>
              <div className="ml-guide">
                <Badge name="wechat" />
                <div>
                  <strong>微信支付</strong>
                  <p>我 → 服务 → 钱包 → 账单。在常见问题等入口下载“用于个人对账”的明细。</p>
                </div>
              </div>
              <div className="ml-guide">
                <Badge name="alipay" />
                <div>
                  <strong>支付宝</strong>
                  <p>我的 → 账单。通过菜单里的交易流水证明或账单下载，选择个人对账。</p>
                </div>
              </div>
              {help}
              <button
                type="button"
                className="ml-primary"
                disabled={busy}
                onClick={() => bill.current?.click()}
              >
                <FolderOpen size={17} />
                选择本机文件
              </button>
              <p className="ml-caption">单工作表 · 最大 12 MB · 三万行以内</p>
            </>
          )}
          {panel === 'preview' && preview && plan && (
            <>
              <div className="ml-guide">
                <Badge name={preview.source} />
                <strong>{SOURCES[preview.source]}</strong>
              </div>
              <p className="ml-note">
                预计净支出{' '}
                {money(
                  plan.add.reduce(
                    (sum, r) =>
                      sum +
                      (r.pending
                        ? 0
                        : r.kind === 'expense'
                          ? r.amountFen
                          : r.kind === 'refund'
                            ? -r.amountFen
                            : 0),
                    0,
                  ),
                )}
              </p>
              <dl>
                {[
                  ['新增', plan.add.length],
                  ['其中待核对', plan.add.filter((r) => r.pending).length],
                  ['重复', plan.duplicates],
                  ['关闭或不计收支', preview.ignored],
                  ['格式异常', preview.invalid],
                ].map(([k, n]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{n} 笔</dd>
                  </div>
                ))}
              </dl>
              {preview.errors.map((e) => (
                <p className="ml-red" key={e.line}>
                  第 {e.line} 行 · {e.reason}
                </p>
              ))}
              {!!plan.changed && (
                <p className="ml-alert">
                  {plan.changed} 笔同号交易的金额或退款状态有变化。原记录保留，请手工核对。
                </p>
              )}
              {plan.add.slice(0, 5).map((r) => (
                <div className="ml-preview" key={r.id}>
                  <span>
                    {r.occurredAt.slice(5, 10)} · {r.merchant}
                  </span>
                  <b>
                    {r.pending ? '待核对' : KINDS[r.kind]} {money(r.amountFen)}
                  </b>
                </div>
              ))}
              {plan.add.length > 0 ? (
                <button
                  className="ml-primary"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await save('commit', { put: plan.add }, '已导入 ' + plan.add.length + ' 笔')
                      setMonth(
                        plan.add
                          .map((r) => r.occurredAt.slice(0, 7))
                          .sort()
                          .at(-1)!,
                      )
                      go('概览')
                    })
                  }
                >
                  确认导入 {plan.add.length} 笔
                </button>
              ) : (
                <p className="ml-muted">没有可新增的账目。</p>
              )}
            </>
          )}
          {panel === 'capture' && (
            <div className="ml-prose">
              <p className="ml-note">{nativeNote}</p>
              {status?.enabled && (
                <div className="ml-diagnosis">
                  <dl>
                    <div>
                      <dt>系统授权</dt>
                      <dd>{status.authorized ? '已授权' : '未授权'}</dd>
                    </div>
                    <div>
                      <dt>监听服务</dt>
                      <dd>
                        {status.connected
                          ? '已连接'
                          : status.connected === false
                            ? '未连接'
                            : '请更新安装包'}
                      </dd>
                    </div>
                    <div>
                      <dt>待同步</dt>
                      <dd>{status.pending} 笔</dd>
                    </div>
                    <div>
                      <dt>待补记</dt>
                      <dd>{missing} 条</dd>
                    </div>
                  </dl>
                  <p>
                    {status.lastTime
                      ? '最近一次 · ' +
                        status.lastTime +
                        ' · ' +
                        (status.lastSource === 'wechat' ? '微信' : '支付宝') +
                        ' · ' +
                        lastReason
                      : '开启后还没有识别到支付凭证。'}
                  </p>
                  <p>
                    通知只显示“收到一条消息”时，无法判断是否付款。可检查微信的通知详情设置，也可以保留隐私设置，手动补记或导入账单。
                  </p>
                  {!status.authorized && (
                    <button
                      type="button"
                      className="ml-primary"
                      onClick={() =>
                        void run(async () => {
                          await nativeLedger.openSettings()
                        })
                      }
                    >
                      去系统授权通知访问
                    </button>
                  )}
                  {status.authorized && status.connected === false && (
                    <button
                      type="button"
                      className="ml-primary"
                      onClick={() =>
                        void run(async () => {
                          await nativeLedger.reconnect()
                          await refresh()
                          setFeedback('已请求系统重新连接')
                        })
                      }
                    >
                      重新连接监听服务
                    </button>
                  )}
                  <button
                    type="button"
                    className="ml-link"
                    onClick={() =>
                      void run(async () => {
                        await nativeLedger.openWeChat()
                      })
                    }
                  >
                    微信系统通知设置
                    <ChevronRight size={16} />
                  </button>
                  <button type="button" className="ml-link" onClick={() => supplementPayment()}>
                    补记一笔微信支付
                    <Plus size={16} />
                  </button>
                </div>
              )}
              {nativeLedger.available ? (
                <>
                  <p>
                    系统通知使用权允许访问设备通知。月簿仅在本机识别微信和支付宝发来的明确支付提醒，忽略一般聊天和验证码，不上传或保存通知原文。消息形式的支付提醒须手动核对。
                  </p>
                  <p>
                    只处理开启后收到的提醒，隐私模式、后台限制和文案变化都可能漏记。请定期导入账单核对。停用会清除未入账通知，已保存记录保留。系统访问权需要另行撤销。
                  </p>
                  <button
                    type="button"
                    className={status?.enabled ? 'ml-soft ml-stop' : 'ml-primary'}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const s = await nativeLedger.setEnabled(!status?.enabled)
                        setStatus(s)
                        close()
                        await action.current('sync', {})
                        await refresh()
                      })
                    }
                  >
                    {status?.enabled ? '停用通知采集' : '我已了解，开启采集'}
                  </button>
                  <button
                    type="button"
                    className="ml-link"
                    onClick={() =>
                      void run(async () => {
                        await nativeLedger.openSettings()
                        close()
                      })
                    }
                  >
                    系统通知访问设置
                  </button>
                  <button
                    type="button"
                    className="ml-link"
                    onClick={() =>
                      void run(async () => {
                        await action.current('sync', {})
                        await refresh()
                      })
                    }
                  >
                    刷新待处理提醒
                  </button>
                </>
              ) : (
                <>
                  <p>
                    只有 Android 安装包可在用户授权后识别新到的支付通知。浏览器和 iPhone
                    请导入个人账单，或手动记录。
                  </p>
                  <button type="button" className="ml-primary" onClick={() => open('import')}>
                    导入账单
                  </button>
                </>
              )}
            </div>
          )}
          {panel === 'restore' && restoreData && (
            <>
              <p className="ml-note">
                备份内 {restoreData.count} 笔记录将替换本机 {rows.length}{' '}
                笔。为防止丢失，请先另存现有数据。
              </p>
              <button
                type="button"
                className="ml-primary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await save('replace', { text: restoreData.text }, '备份已恢复')
                    const latest = restore(restoreData.text)
                      .map((r) => r.occurredAt.slice(0, 7))
                      .sort()
                      .at(-1)
                    setMonth(latest || currentMonth())
                    go('概览')
                  })
                }
              >
                确认恢复
              </button>
            </>
          )}
          {panel === 'clear' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const form = new FormData(e.currentTarget)
                void run(async () => {
                  if (form.get('confirm') !== '清空') throw new Error('请准确输入“清空”')
                  await save('clear', {}, '本机账本已清空')
                  setMonth(currentMonth())
                  await refresh()
                  go('概览')
                })
              }}
            >
              <p className="ml-alert">
                将删除本机 {rows.length}{' '}
                笔账目和通知暂存，停止采集。无法撤销。已保存的备份需自行管理，系统通知权限需另行撤销。
              </p>
              <label>
                输入“清空”确认
                <input name="confirm" autoComplete="off" required />
              </label>
              <button type="submit" className="ml-danger" disabled={busy}>
                永久清空
              </button>
            </form>
          )}
          {panel === 'privacy' && (
            <div className="ml-prose">
              <p>
                净支出为当月消费减去当月到账退款，退款可能使净额为负。分类和渠道按原始消费额统计。收入、转账和待核对不计入。
              </p>
              <p>
                同一平台交易号或通知标识优先去重。跨来源同渠道同额且相差不超过五分钟时，先列入待核对。同额交易和缺单号记录偶有误判，请核对。
              </p>
              <p>
                个人账单在本机解析和存储，没有支付平台账号绑定。账本不额外加锁。删除浏览器数据或卸载应用可能清除本机记录，请定期备份并保护明文文件。
              </p>
              <details>
                <summary>Excel 解压组件许可</summary>
                <pre>{license}</pre>
              </details>
            </div>
          )}
        </PanelDialog>
      )}
    </div>
  )
}
