import { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react'
import {
  ArrowUp,
  Cat,
  House,
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlus,
  Compass,
  Globe2,
  History,
  LockKeyhole,
  MessageCircle,
  Mic,
  Plus,
  ScanSearch,
  Search,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import { type Mode, type Turn, type Vault, type Chat, uid } from './core/state'
import { rememberInChat } from './core/context'
import { type DeviceVault } from './core/vault'
import { runAgent, commitResult, stateLabel } from './core/agent'
import { LedgerEngine, isLedgerAction } from './ledger/engine'
import { nativeLedger } from './ledger/android-bridge'
const LedgerPage = lazy(() =>
  import('./ledger/LedgerPage').then((module) => ({ default: module.LedgerPage })),
)
import { Empty, IconButton, Sheet, errorMessage, type Page, when } from './ui/kit'
import { ResponseView, SourceLink } from './ui/Turns'
const Memories = lazy(() => import('./ui/Personal').then((module) => ({ default: module.Memories })))
import type { Keys } from './ui/Settings'
import { withoutReferences } from './core/memory'
const Settings = lazy(() => import('./ui/Settings').then((m) => ({ default: m.Settings })))
import { PairSheet } from './ui/Pairing'
import { Welcome } from './ui/Welcome'
import { tapDown, tapClick } from './ui/touch'
import { consumePair, type Invitation } from './core/relay'
import { useConnection } from './ui/useConnection'
import type { LedgerState } from './ledger/ledger'
import type { DeviceAction } from './actions/device'
const DeviceEditor = lazy(() => import('./ui/DeviceEditor').then((m) => ({ default: m.DeviceEditor })))
const DraftCard = lazy(() => import('./ui/DeviceEditor').then((m) => ({ default: m.DraftCard })))
const LedgerCard = lazy(() => import('./ui/LedgerCard').then((m) => ({ default: m.LedgerCard })))
import './styles.css'
import './ui/Actions.css'
import './ui/Controls.css'
import './ui/Files.css'
import './ui/MediaMemory.css'
import { fileCount, filePrompt, type ChatFile } from './core/chatFiles'
const FileCards = lazy(() => import('./ui/FileCards').then((m) => ({ default: m.FileCards })))
const FileStart = lazy(() => import('./ui/FileCards').then((m) => ({ default: m.FileStart })))
const Toolkit = lazy(() => import('./ui/Toolkit').then((m) => ({ default: m.Toolkit })))
const Photo = lazy(() => import('./ui/Toolkit').then((m) => ({ default: m.Photo })))
const Voice = lazy(() => import('./ui/Voice').then((m) => ({ default: m.Voice })))

const ledger = new LedgerEngine()
const account = 'device'
const invoke = (op: string, payload?: unknown) => ledger.handle(account, op, payload)
const tabs = [
  ['chat', '助手', House],
  ['web', '搜索', Compass],
  ['ledger', '月簿', Wallet],
  ['memory', '记忆', Brain],
] as const
const pageName: Record<Page, string> = {
  chat: 'mewPA',
  web: '联网搜索',
  memory: '我的',
  ledger: '月簿',
}
const modes: Record<Mode, [string, string, typeof Sparkles]> = {
  auto: ['自动', '按问题选择本机、搜索或已连接的模型', Sparkles],
  web: ['联网', '检索公开资料并给出引用', Globe2],
  deep: ['深搜', '拆分子问题，优先核对多个来源', ScanSearch],
  local: ['仅本机', '不连接模型或检索服务', LockKeyhole],
}
const pageFromHash = () =>
  location.hash === '#growth'
    ? 'memory'
    : (tabs.find((t) => t[0] === location.hash.slice(1))?.[0] ?? 'chat')
const newKeys = () => ({ modelKey: '', searchKey: '' })
export function App({ db, initial }: { db: DeviceVault; initial: Vault }) {
  const [v, setV] = useState(initial)
  const [page, selectPage] = useState<Page>(pageFromHash)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const selectedTab = useRef(page)
  const setPage = useCallback((next: Page) => {
    const index = (p: Page) => tabs.findIndex((t) => t[0] === p)
    if (next === selectedTab.current) return
    setDirection(index(next) < index(selectedTab.current) ? 'back' : 'forward')
    selectedTab.current = next
    selectPage(next)
  }, [])
  const [panel, setPanel] = useState<'history' | 'settings' | 'mode'>()
  const [currentId, setId] = useState<string>(uid)
  const [transient, setTransient] = useState<Turn[]>([])
  const liveChat = useRef<Chat | undefined>(undefined)
  const [privateMode, setPrivate] = useState(false)
  const [credentials, setKeys] = useState<Keys>(newKeys)
  const [pairing, setPairing] = useState<Invitation | true | 'scan' | undefined>(() =>
    consumePair(new URL(location.href), (p) => history.replaceState(null, '', p)),
  )
  // 其他窗口更换服务地址时，绝不能把旧会话密钥交给新服务。
  const keys = credentials.boundTo === v.settings.endpoint ? credentials : newKeys()
  const [draft, setDraft] = useState('')
  const [input, setInput] = useState('')
  const [tool, setTool] = useState<'menu' | 'photo' | 'voice'>()
  const [external, setExternal] = useState<DeviceAction>()
  const [audioFile, setAudioFile] = useState<File>()
  const [voiceDraft, setVoiceDraft] = useState(false)
  const [files, setFiles] = useState<ChatFile[]>([])
  const [pictures, setPictures] = useState<string[]>([])
  const [receipt, setReceipt] = useState(false)
  const [zoom, setZoom] = useState<string>()
  const resetMedia = () => {
    setVoiceDraft(false)
    setFiles([])
    setPictures([])
    setReceipt(false)
    setZoom(undefined)
    setAudioFile(undefined)
    setTool(undefined)
    setExternal(undefined)
  }
  function addFiles(batch: ChatFile[]) {
    if (pictures.length || receipt) {
      toast('请先移除图片，再添加文件。')
      return
    }
    if (batch.length + files.length > fileCount) {
      toast('一次最多选择三份文件。')
      return
    }
    if (batch.some((f) => files.some((prev) => prev.name === f.name && prev.text === f.text))) {
      toast('这份文件已添加。')
      return
    }
    setFiles([...files, ...batch])
    if (mode === 'web' || mode === 'deep') setMode('auto')
    setTool(undefined)
  }
  function addPictures(items: string[], bill = false) {
    if (files.length) {
      toast('文件与图片请分开发送。')
      return
    }
    setTool(undefined)
    if (items.length + pictures.length > 3 || receipt || (bill && pictures.length)) {
      toast('请先清除已选图片。')
      return
    }
    setPictures([...pictures, ...items])
    setReceipt(bill)
    if (bill && !input.trim()) setInput('识别小票并核对账目')
    if (mode === 'web' || mode === 'deep') setMode('auto')
  }
  function finishCard(id: string, answer: string, lastId?: string) {
    if (lastId !== undefined) lastLedgerId.current = lastId || undefined
    setTransient((old) =>
      old.map((t) =>
        t.id === id ? { ...t, answer, task: undefined, action: undefined, pictures: undefined } : t,
      ),
    )
  }
  const [searchText, setSearchText] = useState('')
  const [webTurn, setWebTurn] = useState<Turn>()
  const [searchType, setSearchType] = useState('综合')
  const [mode, setMode] = useState<Mode>('auto')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<{ q: string; stage: string; web: boolean }>()
  const [removing, setRemoving] = useState<string>()
  const lastLedgerId = useRef<string | undefined>(undefined)
  const controller = useRef<AbortController | null>(null)
  const broadcaster = useRef<BroadcastChannel | null>(null)
  const toastTimer = useRef<number>(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const busy = !!pending
  const toast = useCallback((s: string) => {
    setMessage(s)
    window.dispatchEvent(new CustomEvent('mew-toast', { detail: s }))
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setMessage(''), 2900)
  }, [])
  const priorNotes = useRef(v.memories)
  useEffect(() => {
    const previous = priorNotes.current
    priorNotes.current = v.memories
    if (!previous.length) return
    const current = new Set(v.memories.map((m) => m.id))
    const deleted = previous.filter((m) => !current.has(m.id))
    if (!deleted.length) return
    controller.current?.abort()
    if (liveChat.current) liveChat.current = withoutReferences(liveChat.current, deleted)
    setTransient((old) => withoutReferences({ id: currentId, at: 0, turns: old }, deleted).turns)
    setWebTurn(undefined)
  }, [v.memories, currentId])
  const device = useConnection(!!pairing, toast)
  const relay = device.relay
  const restoring = !relay && (device.remembered || device.phase === 'loading')
  const canReadFiles = !!relay || (!restoring && v.settings.useModel)
  const refresh = useCallback(
    () =>
      db
        .load()
        .then((s) => setV((old) => (old.revision > s.revision ? old : s)))
        .catch(() => toast('本机资料读取失败')),
    [db, toast],
  )
  const change = useCallback(
    async (fn: (s: Vault) => void) => {
      try {
        const next = await db.change(fn)
        setV((old) => (old.revision > next.revision ? old : next))
        broadcaster.current?.postMessage(next.revision)
        return true
      } catch (e) {
        toast(errorMessage(e))
        return false
      }
    },
    [db, toast],
  )
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('mewpa-state')
    broadcaster.current = channel
    channel.onmessage = () => {
      setPanel(undefined)
      controller.current?.abort()
      liveChat.current = undefined
      setTransient([])
      setWebTurn(undefined)
      void refresh()
    }
    return () => channel.close()
  }, [refresh])
  useEffect(() => {
    let syncing = false
    let again = false
    const sync = async () => {
      if (document.hidden || !nativeLedger.available) return
      if (syncing) {
        again = true
        return
      }
      syncing = true
      try {
        const answer = (await invoke('sync', {})) as { added: number }
        if (answer.added) toast('月簿已收到 ' + answer.added + ' 条新记录')
      } catch {
        toast('支付通知暂未同步，稍后可在月簿重试')
      } finally {
        syncing = false
        if (again) {
          again = false
          void sync()
        }
      }
    }
    const active = () => {
      if (!document.hidden) {
        void refresh()
        void sync()
      }
    }
    const back = () => {
      setPage(pageFromHash())
      setPanel(undefined)
      setDraft('')
    }
    const readLink = () => {
      const offer = consumePair(new URL(location.href), (url) => history.replaceState(null, '', url))
      if (offer) setPairing(offer)
    }
    window.addEventListener('hashchange', readLink)
    window.addEventListener('popstate', back)
    window.addEventListener('ledger-notifications', sync)
    document.addEventListener('visibilitychange', active)
    void sync()
    return () => {
      window.removeEventListener('popstate', back)
      window.removeEventListener('hashchange', readLink)
      window.removeEventListener('ledger-notifications', sync)
      document.removeEventListener('visibilitychange', active)
    }
  }, [refresh, toast, setPage])
  const chat = v.chats.find((c) => c.id === currentId)
  const turns = [
    ...(chat?.turns || []),
    ...transient.filter((t) =>
      t.trace.notes.every((id) => v.settings.memory && v.memories.some((n) => n.id === id)),
    ),
  ].sort((a, b) => a.at - b.at)
  const stored = webTurn && v.chats.flatMap((c) => c.turns).find((t) => t.id === webTurn.id)
  useEffect(() => {
    if (page === 'chat') end.current?.scrollIntoView({ block: 'end' })
  }, [page, turns.length, pending?.stage])
  useEffect(() => {
    const node = inputRef.current
    if (node) {
      node.style.height = 'auto'
      node.style.height = Math.min(106, node.scrollHeight) + 'px'
    }
  }, [input, page])
  function navigate(to: Page, initialText = '') {
    setPanel(undefined)
    setDraft(initialText)
    if (page !== to) {
      history.pushState({ page: to }, '', location.pathname + location.search + '#' + to)
      setPage(to)
    }
  }
  function newChat(temporary = false, id: string = uid()) {
    controller.current?.abort()
    lastLedgerId.current = undefined
    setId(id)
    liveChat.current = undefined
    setTransient([])
    setPrivate(temporary)
    resetMedia()
    setInput('')
    setMode('auto')
    navigate('chat')
  }
  function go(action: NonNullable<Turn['action']>, text: string) {
    if (action === 'ledger')
      navigate(
        'ledger',
        isLedgerAction(text) && !/删除|取消|清空|撤销|更正|编辑|修改|导入|导出|恢复/.test(text)
          ? text
          : '',
      )
    else if (action === 'settings' || action === 'history') setPanel(action)
    else if (action === 'memory') navigate('memory')
  }
  const common = { v, change, toast }
  async function disconnect(erase = false) {
    resetMedia()
    controller.current?.abort()
    setId(uid())
    liveChat.current = undefined
    setTransient([])
    setWebTurn(undefined)
    await device.forget(erase)
  }
  async function send(raw: string, kind: Mode = mode, web = false, attachments = false) {
    const selected = attachments && !web ? pictures : []
    const hasPictures = selected.length > 0
    const attached = attachments && !web && files.length > 0
    const q =
      raw.trim() ||
      (attached ? filePrompt : '') ||
      (hasPictures ? (receipt ? '识别小票并核对账目' : '请描述图片中的主要内容。') : '')
    if (controller.current || !q) return
    if (attached && (kind === 'local' || !canReadFiles)) {
      toast(
        kind === 'local'
          ? '仅本机模式可以预览文件，切换到自动后再发送。'
          : restoring
            ? '正在等待电脑恢复连接，文件已保留。'
            : '请先配对电脑或在设置里连接模型。',
      )
      return
    }
    if (hasPictures && kind === 'local') {
      toast('已选择仅本机，图片没有发送。')
      return
    }
    if (hasPictures && !(relay?.vision || (!relay && v.settings.useModel))) {
      toast('请配对支持图片的电脑，或在设置里连接识图模型。')
      return
    }
    const request = new AbortController()
    controller.current = request
    const target = web ? uid() : currentId
    const start = v.revision
    const stage = (stage: string) => setPending({ q, stage, web })
    stage('正在整理问题')
    if (web) setWebTurn(undefined)
    else if (!attached) setInput('')
    try {
      const selectedVault = restoring ? { ...v, settings: { ...v.settings, useModel: false } } : v
      const result = await runAgent(selectedVault, q, {
        mode: kind,
        ...(relay ? { relay } : keys),
        chat: target,
        temporary: privateMode,
        liveChat: web ? undefined : liveChat.current,
        voiceInput: attachments && !web && voiceDraft,
        signal: request.signal,
        step: stage,
        pictures: hasPictures ? selected : undefined,
        files: attached ? files : undefined,
        receipt: hasPictures && receipt,
        lastLedgerId: lastLedgerId.current,
        ledgerState: async () => (await invoke('read', {})) as LedgerState,
        ledger: (text, date) => ledger.answer(account, text, date),
      })
      if (request.signal.aborted) return
      if (relay && (result.turn.trace.method === 'unavailable' || result.turn.action === 'settings'))
        void device.check()
      if (!result.volatile || result.write) {
        const saved = await change((s) => {
          if (start !== s.revision) throw Error('本机资料已更新，请重新发送')
          commitResult(s, target, result)
        })
        if (!saved) {
          if (!web) setInput(q)
          return
        }
      }
      if (!web) {
        if (attachments) setVoiceDraft(false)
        const active =
          liveChat.current?.id === target
            ? liveChat.current
            : { id: target, at: result.turn.at, turns: [] }
        rememberInChat(active, result.turn, privateMode || !v.settings.history)
        liveChat.current = active
      }
      if (attached && result.turn.files) {
        setFiles([])
        setInput((old) => (old === raw ? '' : old))
      }
      if (hasPictures && result.turn.pictures) {
        setPictures([])
        setReceipt(false)
      }
      if (hasPictures && !result.turn.pictures) setInput(q)
      if (web) setWebTurn(result.turn)
      else if (result.volatile)
        setTransient((old) => {
          const next = [...old, result.turn].slice(-40)
          // 限制已展示图片的解码内存，既不持久化，也不在下次提问时隐式上传。
          const keep = new Set(next.filter((t) => t.pictures?.length).slice(-3))
          const fileTurns = new Set(next.filter((t) => t.files?.length).slice(-3))
          return next.map((t) => {
            if (t.files && !fileTurns.has(t)) return { ...t, files: undefined }
            return t.pictures && !keep.has(t) ? { ...t, pictures: undefined } : t
          })
        })
    } catch (e) {
      if (!request.signal.aborted) {
        toast(errorMessage(e))
        if (attached && relay) void device.check()
        if (!web && !attached) setInput(q)
      }
    } finally {
      controller.current = null
      setPending(undefined)
    }
  }
  function search(raw = searchText) {
    const clean = raw.trim()
    if (clean)
      void send(
        clean + ({ 新闻: ' 新闻', 论文: ' 论文' }[searchType] || ''),
        searchType === '深搜' ? 'deep' : 'web',
        true,
      )
  }
  function start(kind: string) {
    if (kind === 'resume') void device.check()
    if (kind === 'search') navigate('web')
    if (kind === 'pair') setPairing('scan')
    if (kind === 'settings') setPanel('settings')
    if (kind === 'history') setPanel('history')
    if (kind === 'entry') navigate('ledger', '记一笔')
    if (kind === 'ask') inputRef.current?.focus()
    if (kind === 'spend') void send('本月支出按分类统计', 'local')
    if (kind === 'remember') {
      if (privateMode || !v.settings.memory) {
        toast('请先退出临时对话并开启长期记忆')
        return
      }
      setInput('记住，')
      inputRef.current?.focus()
    }
  }
  async function reset() {
    try {
      controller.current?.abort()
      if (nativeLedger.available) {
        await nativeLedger.setEnabled(false)
        await nativeLedger.clear()
      }
      await ledger.purge(account)
      const next = await db.reset()
      await disconnect(true)
      broadcaster.current?.postMessage(next.revision)
      setKeys(newKeys())
      setWebTurn(undefined)
      setSearchText('')
      setV(next)
      newChat()
      toast('本机数据已清除')
    } catch {
      toast('清除未完成，请检查月簿权限后重试')
    }
  }
  const loading = pending && (
    <div className="thinking" role="status">
      <i />
      <span>{pending.stage}</span>
      <button onClick={() => controller.current?.abort()} aria-label="停止生成">
        <Square size={14} />
      </button>
    </div>
  )
  const recent = v.chats
    .flatMap((c) => c.turns)
    .filter((t) => t.trace.queries.length > 0)
    .slice(0, 8)
  const ModeIcon = modes[mode][2]
  const openChat = !!turns.length || pending?.web === false || files.length > 0
  return (
    <div
      onPointerDownCapture={tapDown}
      onClickCapture={tapClick}
      data-page={page}
      data-direction={direction}
      className={'shell ' + (page === 'chat' && !openChat ? 'home' : '')}
    >
      <header className="bar">
        <span className="brand" aria-hidden>
          <Cat size={22} strokeWidth={1.7} />
        </span>
        <h1>{pageName[page]}</h1>
        {page === 'chat' && privateMode && <span className="tag">临时</span>}
        {page === 'chat' && !openChat && (
          <IconButton label="打开搜索" icon={Search} onClick={() => navigate('web')} />
        )}
        {page === 'chat' && openChat && (
          <IconButton
            icon={CirclePlus}
            label="新对话"
            onClick={() => newChat(privateMode)}
            disabled={busy}
          />
        )}
        {(page === 'chat' || page === 'web') && (
          <IconButton
            icon={History}
            label="对话历史"
            onClick={() => setPanel('history')}
            disabled={busy}
          />
        )}
        <IconButton icon={Settings2} label="设置" disabled={busy} onClick={() => setPanel('settings')} />
      </header>
      {page === 'chat' && (
        <>
          <div className="page chat-log">
            {!openChat ? (
              <Welcome
                nickname={v.settings.nickname}
                start={start}
                remember={v.settings.memory}
                privateMode={privateMode}
                paired={!!relay}
                connectionPhase={device.phase}
                remembered={device.remembered}
                expiresAt={relay?.expiresAt}
                model={relay?.model || (v.settings.useModel ? v.settings.model : '')}
              />
            ) : (
              <>
                {!!files.length && !turns.length && !pending && (
                  <Suspense fallback={null}>
                    <FileStart
                      count={files.length}
                      suggest={(text) => {
                        setInput(text)
                        inputRef.current?.focus()
                      }}
                    />
                  </Suspense>
                )}
                {turns.map((t, i) => (
                  <article className="turn" key={t.id}>
                    {t.files && (
                      <Suspense fallback={<small role="status">正在打开文件…</small>}>
                        <FileCards
                          files={t.files}
                          question={t.question}
                          busy={busy}
                          reuse={() => {
                            addFiles(t.files!)
                            inputRef.current?.focus()
                          }}
                        />
                      </Suspense>
                    )}
                    {t.pictures && (
                      <div className="picture-set sent">
                        {t.pictures.map((uri, i) => (
                          <button key={i} onClick={() => setZoom(uri)}>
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
                      go={go}
                      saved={!!chat?.turns.some((old) => old.id === t.id)}
                      retry={
                        i === turns.length - 1 &&
                        !busy &&
                        ((!t.localOnly && !t.action) ||
                          t.trace.method === 'empty' ||
                          t.trace.method === 'unavailable')
                          ? () =>
                              void send(
                                t.question,
                                t.trace.queries.length ? (mode === 'deep' ? 'deep' : 'web') : mode,
                              )
                          : undefined
                      }
                    >
                      {t.task && (
                        <Suspense
                          fallback={
                            <p className="fine" role="status">
                              正在打开草稿…
                            </p>
                          }
                        >
                          {t.task.kind === 'ledger' ? (
                            <LedgerCard
                              plan={t.task}
                              invoke={invoke}
                              toast={toast}
                              complete={(text, lastId) => finishCard(t.id, text, lastId)}
                            />
                          ) : (
                            <DraftCard
                              draft={t.task}
                              edit={() => {
                                if (t.task && t.task.kind !== 'ledger') setExternal(t.task)
                              }}
                            />
                          )}
                        </Suspense>
                      )}
                    </ResponseView>
                  </article>
                ))}
                {pending && !pending.web && (
                  <article className="turn">
                    <div className="question">{pending.q}</div>
                    {loading}
                  </article>
                )}
                <div ref={end} />
              </>
            )}
          </div>
          <div className="composer-wrap">
            {mode !== 'auto' && !privateMode && (
              <div className="mode-hint" role="status">
                <ModeIcon size={14} />
                {modes[mode][1]}
              </div>
            )}
            {privateMode && (
              <p className="private-hint">本次可连续追问，结束后不保留，不使用长期记忆。</p>
            )}
            <div className="composer">
              {!!files.length && (
                <>
                  <Suspense fallback={<small role="status">正在打开文件…</small>}>
                    <FileCards
                      files={files}
                      question={input}
                      busy={busy}
                      remove={(i) => setFiles((old) => old.filter((_, idx) => idx !== i))}
                    />
                  </Suspense>
                  <div className="file-disclosure">
                    {mode === 'local' ? (
                      <button onClick={() => setMode('auto')}>
                        {files.length} 份 · 仅可预览，切换到自动模式
                        <ArrowUpRight size={14} />
                      </button>
                    ) : !canReadFiles ? (
                      <button onClick={() => setPanel('settings')}>
                        {files.length} 份 ·{' '}
                        {restoring ? '等待电脑连接 · 管理连接' : '连接模型后可发送文件'}
                        <ArrowUpRight size={14} />
                      </button>
                    ) : (
                      files.length + ' 份 · 名称和文字发给模型，可在本会话追问'
                    )}
                  </div>
                </>
              )}
              {pictures.length > 0 && (
                <>
                  <div className="picture-set">
                    {pictures.map((uri, i) => (
                      <div key={i}>
                        <button onClick={() => setZoom(uri)}>
                          <img src={uri} alt={'待发送图片 ' + (i + 1)} />
                        </button>
                        <button
                          type="button"
                          aria-label={'移除图片 ' + (i + 1)}
                          disabled={busy}
                          onClick={() => {
                            setPictures((old) => old.filter((_, index) => i !== index))
                            if (receipt) {
                              setReceipt(false)
                              if (input === '识别小票并核对账目') setInput('')
                            }
                          }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  {pictures.length === 1 && (
                    <button
                      type="button"
                      className="receipt-mode"
                      disabled={busy}
                      aria-pressed={receipt}
                      onClick={() => {
                        if (receipt && input === '识别小票并核对账目') setInput('')
                        else if (!receipt && !input.trim()) setInput('识别小票并核对账目')
                        setReceipt(!receipt)
                      }}
                    >
                      {receipt ? <Check size={14} /> : <Plus size={14} />}小票记账
                    </button>
                  )}
                  <p className="picture-hint">
                    {receipt
                      ? '这张图会发给模型提取账目。请先遮住账号，核对后再记账。'
                      : '本轮图片交给模型，当前会话可沿用描述，原图不存历史。'}
                  </p>
                </>
              )}
              <textarea
                ref={inputRef}
                aria-label="消息"
                rows={1}
                maxLength={3000}
                placeholder={
                  files.length
                    ? '输入问题，留空发送可自动总结…'
                    : mode === 'web' || mode === 'deep'
                      ? '输入要查的公开问题…'
                      : mode === 'local'
                        ? '查询手机上的记忆或账目…'
                        : relay || v.settings.useModel
                          ? '今天想聊点什么？'
                          : '搜索、记账，或记住一个偏好…'
                }
                value={input}
                onChange={(e) => {
                  setInput(e.target.value)
                  if (!e.target.value.trim()) setVoiceDraft(false)
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.nativeEvent.isComposing &&
                    !e.shiftKey &&
                    !window.matchMedia('(pointer: coarse)').matches
                  ) {
                    e.preventDefault()
                    void send(input, mode, false, true)
                  }
                }}
              />
              <div className="compose-actions">
                <button
                  type="button"
                  className="composer-tool"
                  aria-label="添加与操作"
                  disabled={busy}
                  onClick={() => setTool('menu')}
                >
                  <Plus size={22} />
                </button>
                <button className="mode" onClick={() => setPanel('mode')}>
                  <ModeIcon size={16} />
                  {modes[mode][0]}
                  <ChevronDown size={14} />
                </button>
                <button
                  aria-pressed={privateMode}
                  className={'temporary ' + (privateMode ? 'on' : '')}
                  disabled={busy}
                  onClick={() => {
                    const currentDraft = input
                    newChat(!privateMode)
                    setInput(currentDraft)
                    setFiles(files)
                    setVoiceDraft(voiceDraft)
                    setWebTurn(undefined)
                    setSearchText('')
                    toast(privateMode ? '已恢复普通对话' : '已开启临时对话')
                  }}
                >
                  <LockKeyhole size={15} />
                  {privateMode ? '已临时' : '临时'}
                </button>
                <button
                  className="composer-tool speak"
                  type="button"
                  disabled={busy || mode === 'local'}
                  aria-label="语音输入"
                  onClick={() => {
                    window.dispatchEvent(new Event('mew-stop-reading'))
                    setTool('voice')
                  }}
                >
                  <Mic size={20} />
                </button>
                <button
                  className="send"
                  aria-label={busy ? '取消请求' : '发送'}
                  disabled={!busy && !input.trim() && !pictures.length && !files.length}
                  onClick={() =>
                    busy ? controller.current?.abort() : void send(input, mode, false, true)
                  }
                >
                  {busy ? (
                    <Square size={17} fill="currentColor" />
                  ) : (
                    <ArrowUp size={23} strokeWidth={2.5} />
                  )}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
      {page === 'web' && (
        <div className="page body-pad research">
          <form
            className="search-field web-search"
            onSubmit={(e) => {
              e.preventDefault()
              search()
            }}
          >
            <Search size={19} />
            <input
              aria-label="公开搜索词"
              value={searchText}
              placeholder="输入公开关键词或问题"
              maxLength={180}
              onChange={(e) => setSearchText(e.target.value)}
              enterKeyHint="search"
            />
            {searchText && (
              <button
                type="button"
                aria-label="清空搜索词"
                onClick={() => {
                  setSearchText('')
                  setWebTurn(undefined)
                }}
              >
                <X size={15} />
              </button>
            )}
            <button
              type="submit"
              className="send"
              aria-label="开始搜索"
              disabled={!searchText.trim() || busy}
            >
              <ArrowUp size={19} />
            </button>
          </form>
          <div className="chips">
            {['综合', '深搜', '论文', '新闻'].map((x) => (
              <button
                type="button"
                key={x}
                className={searchType === x ? 'selected' : ''}
                onClick={() => {
                  setSearchType(x)
                  setWebTurn(undefined)
                }}
                disabled={busy}
              >
                {x}
              </button>
            ))}
          </div>
          {pending?.web ? (
            loading
          ) : webTurn ? (
            <>
              <article className="panel result">
                <div className="meta">
                  <Globe2 size={16} />
                  {stateLabel(webTurn)} · {webTurn.question.slice(0, 43)}
                </div>
                <ResponseView
                  {...common}
                  turn={stored || webTurn}
                  go={go}
                  saved={!!stored}
                  web
                  retry={
                    !busy && (webTurn.trace.method === 'empty' || webTurn.trace.method === 'unavailable')
                      ? () => void send(webTurn.question, searchType === '深搜' ? 'deep' : 'web', true)
                      : undefined
                  }
                />
                {stored && webTurn.evidence.length > 0 && (
                  <button
                    className="soft-btn"
                    onClick={() => {
                      const found = v.chats.find((c) => c.turns.some((t) => t.id === webTurn.id))
                      if (!found) return
                      newChat(false, found.id)
                      setInput('根据这些资料，')
                      requestAnimationFrame(() => inputRef.current?.focus())
                    }}
                  >
                    继续追问
                    <ChevronRight size={15} />
                  </button>
                )}
              </article>
              {webTurn.evidence.length > 0 && (
                <>
                  <div className="section-title">
                    <h2>
                      参考来源 <small>{webTurn.evidence.length}</small>
                    </h2>
                    <span className="fine">
                      {new Date(webTurn.at).toLocaleTimeString('zh-CN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      检索
                    </span>
                  </div>
                  <div className="panel">
                    {webTurn.evidence.map((s, i) => (
                      <SourceLink key={s.url} e={s} index={i} />
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <div className="panel guide search-intro">
                <div className="tile blue">
                  <ScanSearch />
                </div>
                <h2>
                  {
                    {
                      综合: '从网页找到出处',
                      深搜: '拆开问题，多方核对',
                      论文: '从原始出版记录出发',
                      新闻: '只看有日期的报道',
                    }[searchType]
                  }
                </h2>
                <p>
                  {searchType === '新闻'
                    ? '默认只看最近 31 天。免密新闻源覆盖有限。'
                    : '搜索词将提交给已启用的公开来源。不会附上你的个人记忆或账本。'}
                </p>
              </div>
              <div className="section-title">
                <h2>试着搜索</h2>
              </div>
              <div className="panel">
                {['综合', '深搜', '论文', '新闻'].includes(searchType) &&
                  (searchType === '深搜'
                    ? ['比较木星和土星的直径', '对比北京和杭州的气候']
                    : searchType === '论文'
                      ? ['LongMemEval', 'Retrieval augmented generation']
                      : searchType === '新闻'
                        ? ['航天', '人工智能']
                        : ['月球的平均半径是多少？', '杭州西湖', 'James Webb Space Telescope']
                  ).map((q) => (
                    <button
                      key={q}
                      className="line-link"
                      onClick={() => {
                        setSearchText(q)
                        search(q)
                      }}
                    >
                      <Search size={16} />
                      {q}
                      <ArrowUpRight size={16} />
                    </button>
                  ))}
              </div>
              {!!recent.length && !privateMode && v.settings.history && (
                <>
                  <div className="section-title">
                    <h2>最近检索</h2>
                  </div>
                  <div className="panel">
                    {recent.map((t) => (
                      <button
                        key={t.id}
                        className="line-link"
                        onClick={() => {
                          setSearchText(t.question)
                          setWebTurn(t)
                        }}
                      >
                        <History size={17} />
                        {t.question.slice(0, 44)}
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      {page === 'memory' && (
        <Suspense
          fallback={
            <div className="page body-pad" role="status">
              正在打开记忆与偏好…
            </div>
          }
        >
          <Memories {...common} />
        </Suspense>
      )}
      {page === 'ledger' && (
        <Suspense
          fallback={
            <div className="page body-pad" role="status">
              正在打开月簿…
            </div>
          }
        >
          <LedgerPage invoke={invoke} initialText={draft} />
        </Suspense>
      )}
      <nav aria-label="主要功能">
        <i
          aria-hidden="true"
          style={{ transform: 'translateX(' + 100 * tabs.findIndex(([id]) => id === page) + '%)' }}
        />
        {tabs.map(([id, label, Icon]) => (
          <button
            key={id}
            title={label}
            aria-label={label}
            aria-current={id === page ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            <Icon size={19} strokeWidth={id === page ? 1.9 : 1.65} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <Suspense
        fallback={
          <div className="toast" role="status">
            正在打开…
          </div>
        }
      >
        {tool === 'menu' && (
          <Toolkit
            close={() => setTool(undefined)}
            camera={() => setTool('photo')}
            audio={(f) => {
              setAudioFile(f)
              setTool('voice')
            }}
            edit={(initial) => {
              setExternal(initial)
              setTool(undefined)
            }}
            add={addPictures}
            addFiles={addFiles}
            fileSlots={fileCount - files.length}
            enter={() => {
              setTool(undefined)
              start('entry')
            }}
            pair={() => {
              setTool(undefined)
              setPairing(true)
            }}
            remaining={3 - pictures.length}
            receipt={receipt}
            local={mode === 'local'}
            canSee={!!(relay?.vision || (!relay && v.settings.useModel))}
            voice={!!relay?.voice}
            toast={toast}
          />
        )}
        {tool === 'photo' && (
          <Photo
            add={(url) => addPictures([url])}
            close={() => setTool(undefined)}
            choose={() => setTool('menu')}
          />
        )}
        {tool === 'voice' && (
          <Voice
            relay={relay}
            initial={audioFile}
            close={() => {
              setAudioFile(undefined)
              setTool(undefined)
            }}
            insert={(text) => {
              setVoiceDraft(true)
              setInput((prev) => (prev + (prev ? ' ' : '') + text).slice(0, 3000))
              setAudioFile(undefined)
              setTool(undefined)
              toast('语音已转为文字，核对后再发送')
            }}
          />
        )}
      </Suspense>
      {external && (
        <Suspense
          fallback={
            <div className="toast" role="status">
              正在打开草稿…
            </div>
          }
        >
          <DeviceEditor initial={external} toast={toast} close={() => setExternal(undefined)} />
        </Suspense>
      )}
      {zoom && (
        <Sheet title="图片预览" onClose={() => setZoom(undefined)}>
          <img className="media-zoom" alt="聊天图片预览" src={zoom} />
        </Sheet>
      )}
      {pairing && (
        <PairSheet
          initial={typeof pairing === 'object' ? pairing : undefined}
          autoScan={pairing === 'scan'}
          close={() => setPairing(undefined)}
          connected={async (session, invite, remember) => {
            if (!(await device.accept(session, invite, remember))) return
            setPairing(undefined)
            setSearchText('')
            setWebTurn(undefined)
            newChat(files.length ? privateMode : false)
            if (files.length) {
              setFiles(files)
              setInput(input)
              if (mode === 'local') setMode('local')
            }
          }}
        />
      )}
      {panel === 'settings' && (
        <Suspense
          fallback={
            <div className="toast" role="status">
              正在打开设置…
            </div>
          }
        >
          <Settings
            {...common}
            keys={keys}
            saveKeys={setKeys}
            relay={relay}
            openPair={() => setPairing(true)}
            pairingState={device}
            disconnect={() => void disconnect()}
            close={() => {
              setPanel(undefined)
              setWebTurn(undefined)
            }}
            clearSession={() => newChat()}
            reset={reset}
          />
        </Suspense>
      )}
      {panel === 'history' && (
        <Sheet
          title="对话历史"
          onClose={() => {
            setPanel(undefined)
            setRemoving(undefined)
          }}
        >
          <button className="line-link" onClick={() => newChat()}>
            <Plus size={20} />
            新建对话
            <ChevronRight size={16} />
          </button>
          {!v.chats.length && (
            <Empty title="还没有保留的对话" icon={MessageCircle}>
              本机对话会显示在这里，临时对话和账目查询除外。
            </Empty>
          )}
          {v.chats.map((c) => (
            <div key={c.id} className="hist-row">
              <button onClick={() => newChat(false, c.id)}>
                <b>{c.turns[0].question}</b>
                <small>
                  {when(c.at)} · {c.turns.length} 轮
                </small>
              </button>
              {removing === c.id ? (
                <>
                  <button
                    className="red"
                    onClick={() => {
                      void change((s) => {
                        s.chats = s.chats.filter((v) => v.id !== c.id)
                      })
                      if (c.id === currentId) newChat()
                      setRemoving(undefined)
                      setWebTurn(undefined)
                    }}
                  >
                    删除
                  </button>
                  <IconButton icon={X} label="取消" onClick={() => setRemoving(undefined)} />
                </>
              ) : (
                <IconButton icon={Trash2} label="删除对话" onClick={() => setRemoving(c.id)} />
              )}
            </div>
          ))}
        </Sheet>
      )}
      {panel === 'mode' && (
        <Sheet title="回答方式" onClose={() => setPanel(undefined)}>
          {!!files.length && <p className="fine">文件问答不会联网检索。移除附件后可选择联网或深搜。</p>}
          {(Object.keys(modes) as Mode[]).map((key) => {
            const [label, hint, Icon] = modes[key]
            return (
              <button
                key={key}
                disabled={!!files.length && (key === 'web' || key === 'deep')}
                className="line-link mode-row"
                onClick={() => {
                  setMode(key)
                  setPanel(undefined)
                }}
              >
                <Icon size={20} />
                <span>
                  {label}
                  <small>{hint}</small>
                </span>
                {mode === key && <Check size={18} />}
              </button>
            )
          })}
        </Sheet>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
