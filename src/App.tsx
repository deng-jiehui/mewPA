import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Cat,
  House,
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
import { rememberInChat, rememberInterrupted } from './core/context'
import { type DeviceVault, type AttachmentWrite } from './core/vault'
import { runAgent, commitResult, stateLabel } from './core/agent'
import { ChatAttachments, restoreCards, useChatAttachments } from './ui/ChatAttachments'
import { rememberAttachment, type AttachmentContext } from './core/attachmentContext'
import type { LedgerTopic } from './core/ledgerChat'
import { useLedgerReview } from './ui/LedgerReview'
import { LedgerEngine, isLedgerAction } from './ledger/engine'
import { nativeLedger } from './ledger/android-bridge'
import { LiveReply, beginReply, keepOnPage, type LiveMessage, type ActiveReply } from './ui/LiveReply'
import { Transcript, useTranscriptActions } from './ui/Transcript'
import { Empty, IconButton, Sheet, errorMessage, type Page, when } from './ui/kit'
import { ResponseView, SourceLink } from './ui/Turns'
import { Settings, type Keys } from './ui/Settings'
import { withoutReferences } from './core/memory'
import { PairSheet } from './ui/Pairing'
import { Welcome } from './ui/Welcome'
import { tapDown, tapCancel, tapClick, useComposerTap } from './ui/touch'
import { consumePair, type Invitation } from './core/relay'
import { useConnection } from './ui/useConnection'
import { useUpdate } from './ui/useUpdate'
import type { LedgerState } from './ledger/ledger'
import type { DeviceAction } from './actions/device'
import './styles.css'
import './ui/Actions.css'
import './ui/Controls.css'
import './ui/Files.css'
import './ui/MediaMemory.css'
import { fileCount, filePrompt, type ChatFile } from './core/chatFiles'
// 常用操作面板随应用就绪，PDF、Office 和二维码解析仍按需加载。
import { Toolkit, Photo } from './ui/Toolkit'
import { Voice } from './ui/Voice'
import { LedgerPage } from './ledger/LedgerPage'
import { Memories } from './ui/Personal'
import { DeviceEditor } from './ui/DeviceEditor'
import { FileCards, FileStart } from './ui/FileCards'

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
const modes: Record<Mode, [string, typeof Sparkles]> = {
  auto: ['自动', Sparkles],
  web: ['联网', Globe2],
  deep: ['深搜', ScanSearch],
}
const pageFromHash = () =>
  location.hash === '#growth'
    ? 'memory'
    : (tabs.find((t) => t[0] === location.hash.slice(1))?.[0] ?? 'chat')
const newKeys = () => ({ modelKey: '', searchKey: '' })
export function App({ db, initial }: { db: DeviceVault; initial: Vault }) {
  const [v, setV] = useState(initial)
  const update = useUpdate()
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
  const [currentId, setId] = useState<string>(() => {
    try {
      const id = sessionStorage.getItem('mewpa-update-chat')
      sessionStorage.removeItem('mewpa-update-chat')
      if (id && initial.settings.history && initial.chats.some((c) => c.id === id)) return id
    } catch {
      /* 禁止会话存储时可通过对话历史返回。 */
    }
    return uid()
  })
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
  const [audioDraft, setAudioDraft] = useState(false)
  const [files, setFiles] = useState<ChatFile[]>([])
  const [pictures, setPictures] = useState<string[]>([])
  const [receipt, setReceipt] = useState(false)
  const [zoom, setZoom] = useState<string>()
  const resetMedia = () => {
    setVoiceDraft(false)
    setAudioDraft(false)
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
      toast('请先移除图片')
      return
    }
    if (batch.length + files.length > fileCount) {
      toast('最多 3 份文件')
      return
    }
    if (batch.some((f) => files.some((prev) => prev.name === f.name && prev.text === f.text))) {
      toast('已添加')
      return
    }
    setFiles([...files, ...batch])
    if (mode === 'web' || mode === 'deep') setMode('auto')
    setTool(undefined)
  }
  function addPictures(items: string[], bill = false) {
    if (files.length) {
      toast('文件和图片需分开发送')
      return
    }
    setTool(undefined)
    if (items.length + pictures.length > 3 || receipt || (bill && pictures.length)) {
      toast('请先移除图片')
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
  const [pending, setPending] = useState<LiveMessage>()
  const [removing, setRemoving] = useState<string>()
  const lastLedgerId = useRef<string | undefined>(undefined)
  const lastLedgerTopic = useRef<LedgerTopic | undefined>(undefined)
  const ledgerReview = useLedgerReview()
  const controller = useRef<ActiveReply | null>(null)
  const stoppedWrite = useRef<Promise<number> | undefined>(undefined)
  const broadcaster = useRef<BroadcastChannel | null>(null)
  const toastTimer = useRef<number>(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const busy = !!pending
  const toast = useCallback((s: string) => {
    setMessage(s)
    window.dispatchEvent(new CustomEvent('mew-toast', { detail: s }))
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setMessage(''), 2900)
  }, [])
  const chat = v.chats.find((c) => c.id === currentId)
  const shelf = useChatAttachments(db, currentId, chat, v.settings.history && !privateMode, toast)
  const priorNotes = useRef(v.memories)
  useEffect(() => {
    const previous = priorNotes.current
    priorNotes.current = v.memories
    if (!previous.length) return
    const current = new Set(v.memories.map((m) => m.id))
    const deleted = previous.filter((m) => !current.has(m.id))
    if (!deleted.length) return
    lastLedgerTopic.current = undefined
    shelf.reset()
    controller.current?.abort()
    if (liveChat.current) liveChat.current = withoutReferences(liveChat.current, deleted)
    setTransient((old) => withoutReferences({ id: currentId, at: 0, turns: old }, deleted).turns)
    setWebTurn(undefined)
  }, [v.memories, currentId])
  const device = useConnection(!!pairing, toast)
  const relay = device.relay
  const restoring = !relay && (device.remembered || device.phase === 'loading')
  // 待授权的数据固定给原会话和原模型。切换连接后不能继续之前的发送。
  useLayoutEffect(
    () => () => {
      lastLedgerTopic.current = undefined
      shelf.reset()
      controller.current?.abort()
    },
    [
      currentId,
      privateMode,
      relay?.token,
      relay?.endpoint,
      relay?.model,
      relay?.since,
      v.settings.model,
      v.settings.useModel,
      v.settings.endpoint,
      keys.modelKey,
    ],
  )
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
    async (fn: (s: Vault) => void, attachment?: AttachmentWrite) => {
      try {
        const next = await db.change(fn, attachment)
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
      lastLedgerTopic.current = undefined
      shelf.reset()
      liveChat.current = undefined
      setTransient([])
      setWebTurn(undefined)
      void refresh().then(shelf.reset)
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
        toast('通知同步失败')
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
  const turns = useMemo(
    () =>
      [
        ...restoreCards(chat?.turns || [], shelf.items),
        ...transient.filter((t) =>
          t.trace.notes.every((id) => v.settings.memory && v.memories.some((n) => n.id === id)),
        ),
      ].sort((a, b) => a.at - b.at),
    [chat?.turns, shelf.items, transient, v.settings.memory, v.memories],
  )
  const stored = useMemo(() => {
    if (page !== 'web' || !webTurn) return
    for (const c of v.chats) {
      const match = c.turns.find((t) => t.id === webTurn.id)
      if (match) return match
    }
  }, [page, webTurn, v.chats])
  const followEnd = useRef(true)
  useLayoutEffect(() => {
    if (page === 'chat' && pending && !pending.web && followEnd.current && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [page, pending?.turn.answer])
  useLayoutEffect(() => {
    if (page === 'chat' && end.current && log.current) {
      followEnd.current = true
      log.current.scrollTop = log.current.scrollHeight
    }
  }, [page, currentId, pending?.turn.id])
  // 键盘和多行输入改变可见高度时，只跟随原本停在底部的对话。
  useLayoutEffect(() => {
    const el = log.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      followEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
    }
    const observer = new ResizeObserver(() => {
      if (followEnd.current && end.current) el.scrollTop = el.scrollHeight
    })
    el.addEventListener('scroll', measure, { passive: true })
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [page, currentId])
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
    // 同一帧内也可能有多次导航，按最后确认的目标判断，避免忽略快速返回。
    if (selectedTab.current !== to) {
      history.pushState({ page: to }, '', location.pathname + location.search + '#' + to)
      setPage(to)
    }
  }
  function newChat(temporary = false, id: string = uid()) {
    controller.current?.abort()
    lastLedgerId.current = undefined
    lastLedgerTopic.current = undefined
    shelf.reset()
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
    shelf.reset()
    liveChat.current = undefined
    setTransient([])
    setWebTurn(undefined)
    await device.forget(erase)
  }
  function stopReply() {
    const active = controller.current
    if (!active || active.signal.aborted || active.saving) return
    controller.current = null
    active.abort()
    const turn: Turn = { ...active.turn, answer: active.text, interrupted: 'stopped' }
    if (active.web) setWebTurn(turn)
    else {
      if (active.attachment) {
        const context = rememberAttachment(active.attachment, turn.question, turn.answer, true)
        shelf.retain(context)
        if (active.text.trim() && !privateMode && v.settings.history) {
          if (turn.files || turn.pictures || turn.retryAudio) turn.id = context.id
          turn.trace = {
            ...turn.trace,
            method: 'model',
            audience: context.audience,
            financial: context.source.kind === 'statement',
            paired: !!relay,
            fileTools: (relay ? relay.fileTools : v.settings.fileTools)
              ? (active.turn.trace.fileTools ?? [])
              : undefined,
          }
          if (context.source.kind === 'statement')
            turn.fileScope = context.source.full ? 'full' : 'summary'
          if (context.source.kind === 'files')
            turn.fileScope = context.source.files.some((f) => f.partial) ? 'excerpt' : 'full'
          // 中断时也要等文件和问答一起写完。随后立即提交的追问使用写入后的版本号。
          const save = change(
            (s) => {
              if (s.revision !== v.revision) throw Error('资料已更新，未保存中断消息')
            },
            { turn, context },
          ).then((ok) => {
            if (!ok) setTransient((old) => keepOnPage(old, turn))
            return v.revision + Number(ok)
          })
          stoppedWrite.current = save
          setPending(undefined)
          return
        }
      } else if (active.audience) {
        const live = liveChat.current ?? { id: currentId, at: turn.at, turns: [] }
        rememberInterrupted(live, {
          id: turn.id,
          question: turn.question,
          answer: turn.answer,
          at: turn.at,
          audience: active.audience,
          modality: turn.files ? 'file' : turn.pictures ? 'image' : undefined,
          paired: !!relay,
        })
        liveChat.current = live
      }
      setTransient((old) => keepOnPage(old, turn))
    }
    setPending(undefined)
  }

  async function send(raw: string, kind: Mode = mode, web = false, attachments: boolean | Turn = false) {
    const draft = attachments === true && !web
    const retry = typeof attachments === 'object' ? attachments : undefined
    const selected = draft ? pictures : (retry?.pictures ?? [])
    const attached = draft ? files : (retry?.files ?? [])
    const bill = draft ? receipt : !!retry?.retryReceipt
    const voice = draft ? voiceDraft : retry?.modality === 'voice'
    const q =
      raw.trim() ||
      (attached.length ? filePrompt : '') ||
      (selected.length ? (bill ? '识别小票并核对账目' : '请描述图片中的主要内容。') : '')
    if (!q || controller.current?.saving) return
    if (!web && shelf.loading) {
      toast('正在读取对话附件')
      return
    }
    if (attached.length && !canReadFiles) {
      toast(restoring ? '连接中' : '请连接模型')
      return
    }
    if (selected.length && !(relay?.vision || (!relay && v.settings.useModel))) {
      toast('需连接识图模型')
      return
    }

    stopReply()
    const request = beginReply(q, kind, web, {
      files: attached.length ? attached : undefined,
      pictures: selected.length ? selected : undefined,
      modality: voice ? 'voice' : undefined,
      retryReceipt: bill,
      retryAudio: draft ? audioDraft : retry?.retryAudio,
    })
    controller.current = request
    const target = web ? uid() : currentId
    let start = v.revision
    const valid = () => controller.current === request && !request.signal.aborted
    const stage = (stage: string) => {
      if (valid()) setPending({ turn: { ...request.turn, answer: request.text }, stage, web })
    }
    // 消息交给本轮请求后立即释放输入栏。之后的响应不能改写下一条草稿。
    if (draft) {
      inputRef.current?.blur()
      setInput('')
      setPictures([])
      setFiles([])
      setVoiceDraft(false)
      setAudioDraft(false)
      setReceipt(false)
    }
    if (web) setWebTurn(undefined)
    stage('正在整理问题')
    let frame: number | undefined
    const update = (text: string) => {
      if (!valid()) return
      request.text = text
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        if (valid())
          setPending((last) =>
            last?.turn.id === request.turn.id
              ? { ...last, turn: { ...request.turn, answer: request.text } }
              : last,
          )
      })
    }
    const failed = (message: string) => {
      const turn: Turn = { ...request.turn, answer: request.text || message, interrupted: 'failed' }
      if (web) setWebTurn(turn)
      else setTransient((old) => keepOnPage(old, turn))
    }
    try {
      if (stoppedWrite.current) {
        start = Math.max(start, await stoppedWrite.current)
        if (!valid()) return
        stoppedWrite.current = undefined
      }
      const selectedVault = restoring ? { ...v, settings: { ...v.settings, useModel: false } } : v
      const result = await runAgent(selectedVault, q, {
        mode: kind,
        ...(relay ? { relay } : keys),
        chat: target,
        temporary: privateMode,
        liveChat: web ? undefined : liveChat.current,
        voiceInput: voice,
        audioFile: request.turn.retryAudio && !attached.length && !selected.length,
        attachment: web ? undefined : shelf.selected(),
        library: web ? undefined : shelf.items,
        confirmAttachment: web
          ? undefined
          : async (data) =>
              valid() &&
              selectedTab.current === 'chat' &&
              (await ledgerReview.request({ ...data, source: '已有附件' }, request.signal)) === true,
        onAttachment: (context) => {
          if (valid() && !web) request.attachment = context
        },
        onFileTools: (steps) => {
          if (valid() && !web) request.turn.trace.fileTools = steps
        },
        signal: request.signal,
        step: stage,
        onText: update,
        onContext: (audience) => {
          if (valid() && !web) request.audience = audience
        },
        pictures: request.turn.pictures,
        files: request.turn.files,
        receipt: bill,
        lastLedgerId: lastLedgerId.current,
        ledgerState: web ? undefined : async () => (await invoke('read', {})) as LedgerState,
        ledgerTopic: web ? undefined : lastLedgerTopic.current,
        confirmLedger: web
          ? undefined
          : (data) =>
              valid() && selectedTab.current === 'chat'
                ? ledgerReview.request(data, request.signal)
                : Promise.resolve(false),
      })
      if (!valid()) return
      if (result.cancelled) {
        if (attached.length || selected.length)
          setTransient((old) =>
            keepOnPage(old, { ...request.turn, answer: '已取消', interrupted: 'stopped' }),
          )
        else if (draft) setInput((old) => old || q)
        return
      }
      // 取消或解析失败保留上次选中的账单，重试时不能误切到月簿。
      if (!web && (!result.turn.trace.financial || result.ledgerTopic))
        lastLedgerTopic.current = result.ledgerTopic
      if (relay && (result.turn.trace.method === 'unavailable' || result.turn.action === 'settings'))
        void device.check()
      if (
        request.text &&
        !['model', 'grounded', 'recall', 'extract'].includes(result.turn.trace.method)
      ) {
        failed('回答中断')
        return
      }
      const record =
        !web && result.attachment && !privateMode && v.settings.history
          ? { turn: result.turn, context: result.attachment }
          : undefined
      if (!result.volatile || result.write || record) {
        request.saving = true
        setPending((last) => last && { ...last, saving: true })
        const saved = await change((s) => {
          request.signal.throwIfAborted()
          if (start !== s.revision) throw Error('资料已更新，请重试')
          commitResult(s, target, result)
        }, record)
        if (!valid()) return
        if (!saved) {
          failed('保存失败')
          return
        }
      }
      if (!web && result.attachment) {
        shelf.retain(result.attachment)
      } else if (!web) {
        const active =
          liveChat.current?.id === target
            ? liveChat.current
            : { id: target, at: result.turn.at, turns: [] }
        rememberInChat(active, result.turn, privateMode || !v.settings.history)
        liveChat.current = active
      }
      if (web) setWebTurn(result.turn)
      else if (result.volatile && !record) setTransient((old) => keepOnPage(old, result.turn))
    } catch (e) {
      if (valid()) {
        failed(errorMessage(e))
        if (attached.length && relay) void device.check()
      }
    } finally {
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (controller.current === request) {
        controller.current = null
        setPending(undefined)
      }
    }
  }
  async function chooseAttachment(item?: AttachmentContext) {
    if (controller.current) return
    shelf.select(item)
    if (!privateMode && v.settings.history && chat?.attachmentIds?.length) {
      await change((s) => {
        const found = s.chats.find((c) => c.id === currentId)
        if (found && (!item || found.attachmentIds?.includes(item.id))) found.activeAttachment = item?.id
      })
    }
  }
  const composerTap = useComposerTap()
  function submitComposer() {
    void send(inputRef.current?.value ?? input, mode, false, true)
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
    if (kind === 'spend') navigate('ledger')
    if (kind === 'remember') {
      if (privateMode || !v.settings.memory) {
        toast('请开启长期记忆')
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
      toast('清除失败')
    }
  }
  const loading = pending && <LiveReply message={pending} stop={stopReply} zoom={setZoom} />
  const recent = useMemo(() => {
    const found: Turn[] = []
    if (page !== 'web' || webTurn || privateMode || !v.settings.history) return found
    for (const c of v.chats) {
      for (const t of c.turns) {
        if (t.trace.queries.length) found.push(t)
        if (found.length === 8) return found
      }
    }
    return found
  }, [page, webTurn, privateMode, v.settings.history, v.chats])
  const events = useTranscriptActions({
    reuse: (batch) => {
      addFiles(batch)
      inputRef.current?.focus()
    },
    retry: (t) =>
      void send(
        t.question,
        t.retryMode ?? (t.trace.queries.length ? (mode === 'deep' ? 'deep' : 'web') : mode),
        false,
        t.interrupted ? t : false,
      ),
    zoom: setZoom,
    edit: setExternal,
    go,
    finishCard,
  })
  const openChat = !!turns.length || pending?.web === false || files.length > 0
  return (
    <div
      onPointerDownCapture={tapDown}
      onPointerCancelCapture={tapCancel}
      onClickCapture={tapClick}
      data-page={page}
      data-direction={direction}
      data-update={update.phase === 'ready' || update.phase === 'native' ? 'ready' : undefined}
      className={'shell ' + (page === 'chat' && !openChat ? 'home' : '')}
    >
      <header className="bar">
        <span className="brand" aria-hidden>
          <Cat size={22} strokeWidth={1.7} />
        </span>
        <h1>{pageName[page]}</h1>
        {page === 'chat' && (
          <button
            className="mode"
            aria-haspopup="dialog"
            aria-label={'回答方式，' + modes[mode][0] + (privateMode ? '，临时对话' : '')}
            onClick={() => setPanel('mode')}
          >
            {privateMode && <LockKeyhole size={13} />}
            <span>{modes[mode][0]}</span>
            <ChevronDown size={13} />
          </button>
        )}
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
          <div className="page chat-log" ref={log}>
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
                  <FileStart
                    count={files.length}
                    suggest={(text) => {
                      setInput(text)
                      inputRef.current?.focus()
                    }}
                  />
                )}
                <Transcript
                  key={currentId}
                  {...common}
                  turns={turns}
                  stored={chat?.turns}
                  events={events}
                  busy={busy}
                  invoke={invoke}
                />
                {pending && !pending.web && loading}
                <div ref={end} />
              </>
            )}
          </div>
          <div className="composer-wrap">
            <div className="composer" {...composerTap}>
              {!files.length && !pictures.length && !audioDraft && mode === 'auto' && (
                <ChatAttachments
                  items={shelf.items}
                  active={shelf.active}
                  choose={chooseAttachment}
                  busy={busy}
                />
              )}
              {!!files.length && (
                <>
                  <FileCards
                    files={files}
                    onDemand={relay ? relay.fileTools : v.settings.fileTools}
                    question={input}
                    chooseExcerpt={(excerptOnly) =>
                      setFiles((old) => old.map((f) => ({ ...f, excerptOnly })))
                    }
                    busy={false}
                    remove={(i) => setFiles((old) => old.filter((_, idx) => idx !== i))}
                  />

                  {!canReadFiles && (
                    <button className="text-btn" onClick={() => setPanel('settings')}>
                      连接模型
                    </button>
                  )}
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
                </>
              )}
              <div className="compose-actions">
                <button
                  type="button"
                  className="composer-tool"
                  aria-label="添加与操作"
                  onClick={() => setTool('menu')}
                >
                  <Plus size={22} />
                </button>
                <textarea
                  ref={inputRef}
                  aria-label="消息"
                  rows={1}
                  enterKeyHint="send"
                  maxLength={3000}
                  placeholder="消息"
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value)
                    if (!e.target.value.trim()) {
                      setVoiceDraft(false)
                      setAudioDraft(false)
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.nativeEvent.isComposing &&
                      !e.shiftKey &&
                      e.nativeEvent.keyCode !== 229
                    ) {
                      e.preventDefault()
                      submitComposer()
                    }
                  }}
                />
                <button
                  className="composer-tool speak"
                  type="button"
                  aria-label="语音输入"
                  onClick={() => {
                    window.dispatchEvent(new Event('mew-stop-reading'))
                    setTool('voice')
                  }}
                >
                  <Mic size={20} />
                </button>
                {busy && (
                  <button
                    type="button"
                    className="stop-stream"
                    aria-label="停止生成"
                    disabled={pending?.saving}
                    onClick={stopReply}
                  >
                    <Square size={15} fill="currentColor" />
                  </button>
                )}
                <button
                  className="send"
                  type="button"
                  aria-label="发送"
                  disabled={
                    shelf.loading ||
                    pending?.saving ||
                    (!input.trim() && !pictures.length && !files.length)
                  }
                  onClick={submitComposer}
                >
                  <ArrowUp size={23} strokeWidth={2.5} />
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
              placeholder="搜索"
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
              {!recent.length && (
                <div className="search-mark" aria-hidden="true">
                  <Search size={40} strokeWidth={1.4} />
                </div>
              )}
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
      {page === 'memory' && <Memories {...common} />}
      {page === 'ledger' && <LedgerPage invoke={invoke} initialText={draft} />}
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
            {id === page && <span>{label}</span>}
          </button>
        ))}
      </nav>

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
          insert={(text, file) => {
            setVoiceDraft(true)
            if (file) {
              setAudioDraft(true)
              setMode('auto')
            }
            setInput((prev) => (prev + (prev ? ' ' : '') + text).slice(0, 3000))
            setAudioFile(undefined)
            setTool(undefined)
          }}
        />
      )}

      {external && (
        <DeviceEditor initial={external} toast={toast} close={() => setExternal(undefined)} />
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
            }
          }}
        />
      )}
      {panel === 'settings' && (
        <Settings
          update={update}
          beforeApply={() => {
            if (chat && !privateMode && v.settings.history) {
              try {
                sessionStorage.setItem('mewpa-update-chat', chat.id)
              } catch {
                /* 保存的对话仍在历史内。 */
              }
            }
          }}
          deferUpdate={
            !!(
              busy ||
              input ||
              files.length ||
              pictures.length ||
              voiceDraft ||
              privateMode ||
              transient.length ||
              tool ||
              pairing ||
              external ||
              searchText ||
              keys.modelKey ||
              keys.searchKey ||
              (relay && !device.remembered)
            )
          }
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
          {!v.chats.length && <Empty title="暂无对话" icon={MessageCircle} />}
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
                    onClick={async () => {
                      const removed = await change((s) => {
                        s.chats = s.chats.filter((v) => v.id !== c.id)
                      })
                      if (!removed) return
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
          {(Object.keys(modes) as Mode[]).map((key) => {
            const [label, Icon] = modes[key]
            return (
              <button
                key={key}
                disabled={!!files.length && (key === 'web' || key === 'deep')}
                className="line-link mode-row"
                aria-pressed={mode === key}
                onClick={() => {
                  setMode(key)
                  setPanel(undefined)
                }}
              >
                <Icon size={20} />
                <span>{label}</span>
                {mode === key && <Check size={18} />}
              </button>
            )
          })}
          <button
            className="line-link switch-row temporary"
            role="switch"
            aria-checked={privateMode}
            disabled={busy}
            onClick={() => {
              const draft = input
              newChat(!privateMode)
              setInput(draft)
              setFiles(files)
              setPictures(pictures)
              setReceipt(receipt)
              setVoiceDraft(voiceDraft)
              setAudioDraft(audioDraft)
              setWebTurn(undefined)
              setSearchText('')
            }}
          >
            <LockKeyhole size={18} />
            临时对话
            <span className="switch-dot" />
          </button>
        </Sheet>
      )}
      {ledgerReview.sheet}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
