import { type Turn, type Memory, type Mode, type Vault, type Chat, uid, emptyTrace } from './state'
import { current, rankMemories, learn, detectNote, blocked } from './memory'
import { recallMedia, mediaNames } from './mediaMemory'
import { askPictures, parseReceipt } from './multimodal'
import { choose, topicFor } from './routines'
import { webSearch, avoidsWeb, planQueries } from './search'
import { searchConversation } from './chatSearch'
import { subjectOf, weatherIntent, needsCity } from './publicTopics'
import { appendTurn, audienceFor, combineChat, attachmentReference, missingAnswer } from './context'
import { askFiles, askModel } from './model'
import { NetworkError } from './http'
import { StatementError, wantsTransfers } from '../ledger/statement'
import { FileDeliveryError } from './fileWire'
import { checkFiles, excerptRequested, fileInput, filePrompt, type ChatFile } from './chatFiles'
import { deviceAction } from '../actions/device'
import { ledgerIntent, ledgerMutation, planLedger } from '../actions/ledger'
import {
  accessQuestion,
  declinesLedgerAccess,
  ledgerDesignQuestion,
  ledgerQuestion,
} from '../actions/ledgerQuery'
import {
  attachmentLabel,
  followQuestion,
  rememberAttachment,
  selectAttachment,
  type AttachmentContext,
  type AttachmentSource,
} from './attachmentContext'
import {
  explicitLedger,
  queryStatement,
  ledgerFollowUp,
  queryLedger,
  type LedgerSession,
  type LedgerTopic,
} from './ledgerChat'
import { bm25 } from './ranking'
import { readRelayReport, relayCall, relayMessage } from './relay'

export interface Session extends LedgerSession {
  confirmAttachment?: (review: {
    host: string
    model: string
    text: string
    question: string
  }) => Promise<boolean>
  attachment?: AttachmentContext
  library?: AttachmentContext[]
  onAttachment?: (context: AttachmentContext) => void
  onFileTools?: (steps: NonNullable<Turn['trace']['fileTools']>) => void
  audioFile?: boolean
  files?: ChatFile[]
  pictures?: string[]
  receipt?: boolean
  lastLedgerId?: string
  mode?: Mode
  temporary?: boolean
  now?: number
  chat?: string
  liveChat?: Chat
  voiceInput?: boolean
  searchKey?: string
  onContext?: (audience: string) => void
}
export interface Result {
  turn: Turn
  attachment?: AttachmentContext
  write?: string
  volatile: boolean
  cancelled?: boolean
  ledgerTopic?: LedgerTopic
}

const personalFinance =
  /(?:我的?|上月|这月|昨天|今天|本月|最近|上周).{0,25}(账单|账本|花了|消费|支出|余额|转账|付款|开销|存款|流水|收入)|记(?:一笔|账|个账)|[付花]了?\s*\d+|账单明细|支付通知|月簿|我的财务|微信转账|支付宝转账|收款码|personal (?:bill|expense)/i
const memoryAsk =
  /你记得|我的(?:名字|喜好|偏好|职业|目标|习惯|计划|忌口|家乡|工作)|我(?:现在|之前|以前)?(?:是[谁誰]|叫什|住在?哪|喜欢什么|在哪个城市|不吃|有什[么麼])|我让你记住|我说过|记得我|记住了什么|what (?:is my|do you remember)|where do i live|my name\?/i
const historyAsk =
  /(?:上次|之前|以前|刚才).{0,12}(?:聊|讨论|提到|问过|说过|讲过|查过)|找回.{0,8}(?:对话|聊天记录)/
const networkIntent =
  /联网|上网|查一下|搜一下|搜搜|搜索|查查|来源|官网|现任|新发布|最新|今日新闻|近期|实时|网页|出处|核实|查证|文献|论文|检索|新闻|search the web|look up|latest|sources?\b/i
const factual =
  /^(?:什么是|介绍一下|科普|如何使用|什么叫|哪一年|谁发明|why |when |what |where |who )|(?:是(?:谁|什么|哪|多少)|什么时候|有多(?:远|高|大)|开放时间|区别|历史|有多少|始建|原理|诞生|人口|天气|海拔|发明者|首都|面积|直径|距离地球|时区|百科)/i
const personal =
  /我(?:的|家|叫|在|住|最|今天|昨天|计划|之前|最近|喜欢|刚才|上次)|个人资料|我们家|这个月花|my (?:address|name|home|phone|account)|our private/i
export function isPrivateQuery(text: string) {
  return (
    blocked(text) ||
    wantsTransfers(text) ||
    personal.test(text) ||
    (!ledgerDesignQuestion(text) && (personalFinance.test(text) || ledgerQuestion(text)))
  )
}
export function stateLabel(t: Turn) {
  return {
    device: '设备操作',
    recall: '会话回顾',
    extract: '联网摘录',
    model: '模型回答',
    grounded: '联网回答',
    empty: '联网未找到结果',
    unavailable: '联网失败',
    protected: '隐私保护 · 未联网',
  }[t.trace.method]
}
function quickRecall(v: Vault, q: string, now: number) {
  const active = current(v, now)
  if (!v.settings.memory) return []
  if (/记住了什么|记得我什么|你记得什么|所有记忆|了解我什么/.test(q)) return active.slice(0, 12)
  if (/我(?:以前|之前)/.test(q)) {
    const today = rankMemories(v, q.replace(/以前|之前/, '现在'), now)
    return v.memories
      .filter((m) => m.ended !== undefined && today.some((a) => a.family === m.family))
      .slice(0, 3)
  }
  const ranked = rankMemories(v, q, now)
  const slot = /名字|我叫|我是谁/.test(q)
    ? 'name'
    : /住|城市/.test(q)
      ? 'city'
      : /职业|我的工作/.test(q)
        ? 'job'
        : null
  if (slot) return ranked.filter((n) => n.slot === slot).slice(0, 1)
  if (/喜欢|偏好/.test(q)) return ranked.filter((n) => n.type === 'preference')
  return ranked
}
function extract(t: Turn, labels: string[]) {
  const short = labels.includes('brief'),
    detailed = labels.includes('detail')
  const count = short && !labels.includes('sources') ? 1 : detailed ? 4 : 3
  return t.evidence
    .slice(0, count)
    .map((s, i) => {
      const first = detailed
        ? s.snippet
        : (s.snippet.match(/[^。！？]+[。！？]?/g)?.find((x) => x.length >= 12) ?? s.snippet)
      const size = short ? 110 : detailed ? 330 : 170
      const label = labels.includes('steps') ? i + 1 + '. ' : ''
      return (
        label +
        s.title +
        '\n' +
        first.slice(0, size) +
        (first.length > size ? '…' : '') +
        ' [' +
        (i + 1) +
        ']'
      )
    })
    .join('\n\n')
}
export async function runAgent(v: Vault, input: string, session: Session): Promise<Result> {
  const question =
    input.trim() ||
    (session.files?.length ? filePrompt : '') ||
    (session.pictures?.length
      ? session.receipt
        ? '识别小票并核对账目'
        : '请描述图片中的主要内容。'
      : '')
  if (!question || question.length > 3000) throw Error('请输入 1 至 3000 字的内容')
  const now = session.now ?? Date.now()
  const date = new Date(now)
  const mode = session.mode ?? 'auto'
  const temp = !!session.temporary
  // 配对只覆盖本轮所用服务，不改动原设置，也不向临时后端传送本机记忆。
  const setup = session.relay
    ? {
        ...v.settings,
        useModel: true,
        allowRecallToModel: false,
        model: session.relay.model,
        endpoint: session.relay.endpoint,
      }
    : v.settings
  const sameChat = combineChat(
    session.chat,
    v.chats.find((c) => c.id === session.chat),
    session.liveChat,
    temp || !setup.history,
    question,
  )
  const turn: Turn = {
    ...(temp ? { temporary: true } : {}),
    ...(session.voiceInput ? { modality: 'voice' as const } : {}),
    id: uid(),
    at: now,
    question,
    answer: '',
    topic: topicFor(question),
    evidence: [],
    trace: emptyTrace(now),
  }
  const trace = turn.trace
  if (session.relay) trace.paired = true
  let prepared: AttachmentContext | undefined
  let recipient: string | undefined
  const nativeTools = session.relay ? session.relay.fileTools : setup.fileTools
  async function fileAnswer(source: AttachmentSource, previous?: AttachmentContext) {
    const { askFileAgent } = await import('./fileAgent')
    return askFileAgent(setup, session, question, source, previous, recipient!, trace)
  }
  function prepare(source: AttachmentSource, previous?: AttachmentContext) {
    if (!session.chat || !trace.audience || !recipient) return
    prepared = {
      id: previous?.id ?? turn.id,
      chat: session.chat,
      audience: trace.audience,
      recipient,
      source,
      originals: previous?.originals ?? session.files,
      history: previous?.history ?? [],
    }
    session.onAttachment?.(prepared)
  }
  function finish(
    text: string,
    opts: { action?: Turn['action']; private?: boolean; write?: string } = {},
  ): Result {
    if (session.signal?.aborted) throw new DOMException('已取消', 'AbortError')
    turn.answer = text
    turn.action = opts.action
    turn.localOnly = !!opts.private
    const attachment =
      prepared && trace.method === 'model' ? rememberAttachment(prepared, question, text) : undefined
    return { turn, write: opts.write, volatile: !!opts.private || temp || !setup.history, attachment }
  }
  async function financialAnswer(statement?: ChatFile, previous?: AttachmentContext): Promise<Result> {
    trace.financial = true
    try {
      if (statement || previous) {
        const result = await queryStatement(
          setup,
          question,
          session,
          date,
          recipient!,
          statement,
          previous,
          prepare,
          nativeTools ? fileAnswer : undefined,
        )
        if (result.cancelled) return { ...finish('', { private: true }), cancelled: true }
        trace.method = 'model'
        turn.fileScope = result.full ? 'full' : 'summary'
        return finish(result.answer, { private: true })
      }
      const result = await queryLedger(setup, question, session, date)
      if (result.cancelled) return { ...finish('', { private: true }), cancelled: true }
      trace.method = 'model'
      return { ...finish(result.answer, { private: true }), ledgerTopic: result.topic }
    } catch (error) {
      if (session.signal?.aborted) throw error
      trace.method = 'protected'
      const reason =
        error instanceof StatementError || error instanceof FileDeliveryError
          ? error.message
          : error instanceof NetworkError && error.status === 429
            ? '模型服务限流，请稍后重试'
            : error instanceof NetworkError && [401, 403, 410].includes(error.status)
              ? '连接已失效，请检查配对'
              : '暂时无法读取或分析账单，请重试'
      return finish(reason, { private: true })
    }
  }
  // 老版本传入的离线标志及未知模式都不能意外开启外发。
  if (!['auto', 'web', 'deep'].includes(mode)) return finish('未发送', { private: true })
  const uploaded = !!(session.files?.length || session.pictures?.length || session.audioFile)
  const prior = !uploaded ? selectAttachment(question, session.attachment, session.library) : undefined
  async function attachmentAnswer(previous?: AttachmentContext): Promise<Result> {
    const offline = avoidsWeb(question.replace(/只(?:看|用|根据)我/g, ''))
    if (session.files?.length && (session.pictures?.length || session.receipt))
      throw Error('文件与图片请分开发送。')
    if (
      /(?:不(?:要|可|准|能|用|希望)?|请勿|别|禁止|严禁)(?:将|把)?(?:这份|此)?(?:附件|文件|资料|内容)?(?:发给模型|联[网網]|上网|上传|外发|对外发送|发送给)|(?:只(?:能)?|仅(?:限)?)(?:在)?(?:本地|本机|手机上)|offline only|do not (?:upload|send)/iu.test(
        question,
      )
    )
      return finish('文件未发送', { private: true })
    if (!setup.useModel) return finish('请先连接模型', { private: true, action: 'settings' })
    if (blocked(question)) return finish('敏感内容，未发送', { private: true })
    session.signal?.throwIfAborted()
    if (
      previous &&
      (declinesLedgerAccess(question) ||
        offline ||
        (/(?:不再|不要|别|停止|无需|不用).{0,8}(?:使用|引用|带上|附带|看|发|传|分析).{0,5}(?:文件|附件|账单|原图|照片|图片|原文|全文|表格)/.test(
          question,
        ) &&
          !/仅汇总|只发汇总/.test(question)))
    )
      return finish('附件未发送', { private: true })
    const source = previous?.source
    recipient = await audienceFor(setup, session.relay, session.modelKey ?? '')
    const chatAudience = await audienceFor(setup, session.relay)
    session.signal?.throwIfAborted()
    if (previous && (!session.chat || previous.chat !== session.chat))
      return finish('对话或模型已更换，请重新选择附件', { private: true })
    if (previous && previous.recipient !== recipient) {
      if (!session.confirmAttachment) return finish('模型连接已更换，请重新选择附件', { private: true })
      const allowed = await session.confirmAttachment({
        model: setup.model,
        host: new URL(setup.endpoint).host,
        question,
        text:
          attachmentLabel(previous) +
          (previous.originals?.length ? '\n' + previous.originals.map((f) => f.name).join('、') : ''),
      })
      session.signal?.throwIfAborted()
      if (allowed !== true) return { ...finish('', { private: true }), cancelled: true }
      if (recipient !== (await audienceFor(setup, session.relay, session.modelKey ?? '')))
        return finish('连接已变化，未发送', { private: true })
      previous = { ...previous, audience: chatAudience, recipient, history: [] }
    }
    trace.audience = chatAudience
    if (session.files?.some((f) => f.statement) || source?.kind === 'statement') {
      if (session.files?.length) {
        checkFiles(session.files)
        if (session.files.length !== 1) return finish('请单独选择一份账单', { private: true })
        turn.modality = 'file'
        turn.files = session.files
      }
      if (declinesLedgerAccess(question) || offline) return finish('未发送', { private: true })
      return financialAnswer(session.files?.[0], previous)
    }
    if (
      session.files?.length ||
      source?.kind === 'files' ||
      source?.kind === 'audio' ||
      session.audioFile
    ) {
      const audio = session.audioFile || source?.kind === 'audio'
      const data =
        source?.kind === 'files'
          ? source.files
          : audio
            ? [
                {
                  name: '音频转写',
                  content: source?.kind === 'audio' ? source.transcript : question,
                  partial: false,
                },
              ]
            : fileInput(session.files!, question)
      const partial = data.some((f) => f.partial)
      if (previous && !partial && excerptRequested([], question))
        return finish('请从文件卡重新选择节选范围', { private: true })
      session.step?.(audio ? '正在分析转写' : partial ? '正在分析文件节选' : '正在分析文件')
      session.onContext?.(chatAudience)
      const approved: AttachmentSource =
        source ?? (audio ? { kind: 'audio', transcript: question } : { kind: 'files', files: data })
      prepare(approved, previous)
      const prompt = previous
        ? followQuestion(previous, question)
        : audio
          ? '请根据这段音频转写回答其中的问题，或概括内容。'
          : question
      let answer: string
      try {
        answer = nativeTools
          ? await fileAnswer(approved, previous)
          : await askFiles(setup, session, prompt, data, previous ? undefined : sameChat, trace)
      } catch (error) {
        if (session.signal?.aborted) throw error
        if (error instanceof FileDeliveryError) throw error
        throw Error(session.relay ? relayMessage(error) : '文件分析失败')
      }
      if (!previous) turn.modality = audio ? 'voice' : 'file'
      if (!audio) turn.fileScope = partial ? 'excerpt' : 'full'
      turn.files = session.files
      trace.method = 'model'
      return finish(answer, { private: true })
    }
    if (offline) return finish('图片未发送', { private: true })
    const pictures = source?.kind === 'pictures' ? source.pictures : session.pictures!.slice()
    session.step?.(session.receipt ? '正在识别小票' : '正在查看图片')
    const receipt = !!session.receipt
    let text: string
    try {
      let prompt = question
      if (!receipt) {
        session.onContext?.(chatAudience)
        if (!previous) turn.modality = 'image'
        if (!nativeTools) {
          const { visionQuestion } = await import('./contextPlan')
          prompt = previous
            ? followQuestion(previous, question)
            : visionQuestion(question, sameChat, chatAudience, session.relay, trace)
        }
        prepare({ kind: 'pictures', pictures }, previous)
      }
      text =
        nativeTools && !receipt
          ? await fileAnswer({ kind: 'pictures', pictures }, previous)
          : await askPictures(setup, session, { images: pictures, text: prompt, receipt })
    } catch (e) {
      if (session.signal?.aborted) throw e
      if (e instanceof FileDeliveryError) throw e
      throw Error(session.relay && !session.relay.vision ? '模型不支持识图' : '识图失败')
    }
    turn.pictures = session.pictures
    trace.method = 'model'
    if (receipt) {
      delete turn.modality
      try {
        const state = await session.ledgerState?.()
        if (!state) throw Error()
        turn.task = parseReceipt(text, date, state.version)
        return finish('核对小票', { private: true })
      } catch {
        return finish('小票未识别', {
          private: true,
          action: 'ledger',
        })
      }
    }
    return finish(text, { private: true })
  }
  if (uploaded) return attachmentAnswer()
  const device = /^(?:请|帮我)?(?:记住|记下这个偏好|不要记|忘记)/.test(question)
    ? undefined
    : deviceAction(question, date)
  if (device) {
    turn.task = device
    return finish('待确认', { private: true })
  }
  if (blocked(question)) {
    trace.method = 'protected'
    return finish('敏感内容，未发送', { private: true })
  }
  const finance =
    !ledgerDesignQuestion(question) &&
    (wantsTransfers(question) ||
      ledgerQuestion(question) ||
      ledgerIntent(question) ||
      personalFinance.test(question) ||
      ledgerFollowUp(question, session))
  if (finance && declinesLedgerAccess(question)) {
    trace.method = 'protected'
    return finish('未发送', { private: true })
  }
  const mutation = finance && ledgerMutation(question) && !accessQuestion(question)
  if (session.ledgerState && mutation) {
    const task = planLedger(question, date, await session.ledgerState(), session.lastLedgerId)
    if (task) {
      turn.task = task
      return finish(task.op === 'help' ? task.hint! : !task.rows.length ? '未找到记录' : '待确认', {
        private: true,
        action: 'ledger',
      })
    }
  }
  // 已发附件是当前对话的默认资料。只有明确的其他入口才绕开，省略主语的追问不做关键词匹配。
  if (
    prior &&
    mode === 'auto' &&
    !mutation &&
    !explicitLedger(question) &&
    !weatherIntent(question) &&
    !/^(?:请|我们|先)?(?:换个话题|另一个问题|换个问题|聊点别的|新话题|先不聊这个|讲个笑话|写一首关于.{1,10}的诗)/.test(
      question,
    ) &&
    !/导入账单|导出账单|清空账单|^(?:请|帮我)?(?:记住|忘记|忘掉|清除记忆|删除记忆|别再记住)|我保存的|记忆里|(?:上网|联网)(?:查|搜)|搜索网页|网页搜索|search the web/i.test(
      question,
    )
  )
    return attachmentAnswer(prior)
  // 聊天里的财务问题不能掉入网页检索、普通聊天或带记忆的查询。
  if (finance) {
    if (mutation || /导入账单|导出账单|清空账单/.test(question))
      return finish('请核对账目', { action: 'ledger', private: true })
    if (avoidsWeb(question)) return finish('未发送', { private: true })
    if (!setup.useModel || !session.ledgerState || !session.confirmLedger) {
      trace.method = 'protected'
      return finish(setup.useModel ? '请在助手中查账' : '模型未连接', {
        action: setup.useModel ? undefined : 'settings',
        private: true,
      })
    }
    return financialAnswer()
  }
  if (/^(?:请|帮我)?(?:忘记|忘掉|清除记忆|删除记忆|别再记住)/.test(question))
    return finish('请选择要遗忘的内容', {
      action: 'memory',
      private: true,
    })
  const note = detectNote(question)
  if (
    !note?.explicit &&
    !temp &&
    setup.memory &&
    /照片|图片|图里|张图|截图|语音|音频|录音|转写|文档|文件|附件|表格|PDF/i.test(question)
  ) {
    const recall = recallMedia(v, question, now)
    if (recall && (recall.items.length || /保存|记忆里|记住的/.test(question))) {
      trace.notes = recall.items.map((m) => m.id)
      return finish(
        recall.items.length
          ? '已保存的' +
              mediaNames[recall.kind] +
              '记忆：\n' +
              recall.items.map((m) => '· ' + (m.media?.transcript || m.text)).join('\n')
          : '本机没有找到已保存的' + mediaNames[recall.kind] + '记忆。',
        { action: 'memory', private: true },
      )
    }
  }
  const inThread =
    !!sameChat?.turns.length &&
    setup.useModel &&
    !avoidsWeb(question) &&
    /本(?:次)?(?:对话|轮|会话)|刚才|前面|上(?:一|两|几)(?:轮|句|条|次提问)|开头|最初|开始时|刚刚|这次对话|earlier (?:in|you)|our (?:last|first)/i.test(
      question,
    )
  if (!note?.explicit && !inThread && historyAsk.test(question)) {
    if (temp || !setup.history) return finish('当前模式不读取历史对话。', { private: true })
    const candidates = v.chats.flatMap((c) =>
      c.turns.filter(
        (t) => !t.localOnly && !t.suggestion && !t.trace.notes.length && !historyAsk.test(t.question),
      ),
    )
    const words = question.replace(historyAsk, '').replace(/是什么|什么|那些|一个|的/g, '')
    const scores = bm25(
      words,
      candidates.map((t) => t.question),
    )
    const hits = candidates
      .map((t, i) => ({ t, score: scores[i] }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
    return finish(
      hits.length
        ? '找到这些过去的问题：\n' + hits.map((e) => '· ' + e.t.question.slice(0, 100)).join('\n')
        : '没有找到匹配的历史对话。',
      { action: 'history', private: true },
    )
  }
  const hasEphemeralContext =
    (temp || !setup.history) && !!sameChat?.turns.length && setup.useModel && !avoidsWeb(question)
  if (!note && !inThread && !hasEphemeralContext && memoryAsk.test(question)) {
    const notes = temp ? [] : quickRecall(v, question, now)
    trace.notes = notes.map((m) => m.id)
    if (temp || !setup.memory) return finish('当前模式不读取长期记忆。', { private: true })
    return finish(
      notes.length ? '你之前告诉过我：\n' + notes.map((n) => '· ' + n.text).join('\n') : '暂无相关记忆',
      { action: 'memory', private: true },
    )
  }
  if (note?.explicit) {
    if (!setup.memory || temp) return finish('当前模式不写入记忆。', { private: true })
    return finish('已记住：' + note.text + '。', { write: note.text, action: 'memory' })
  }
  if (/^(?:请|帮我)?(?:记住|不要记|别记|不用记)/.test(question))
    return finish('未保存', { private: true })
  if (note && !setup.history && setup.memory && !temp)
    return finish('对话记录已关闭', {
      action: 'memory',
      private: true,
    })
  if (note && setup.memory && !temp) {
    turn.suggestion = note.text
    return finish('要记住吗？', { action: 'remember' })
  }
  const numbered = question.match(
    /(?:第\s*([1-9]\d?)\s*(?:条|个|篇|份|项)?\s*(?:来源|资料|引用|文献|网页)|(?:来源|引用)\s*[\[【]?([1-9]\d?)[\]】]?)/,
  )
  const follow =
    !!numbered ||
    /(?:根据|基于|只看|结合|总结|继续核对|对比|用)?(?:上述|上面|这些|以上|上一轮|上次的)(?:的)?(?:资料|来源|网页|引用|证据|文章|检索结果)/.test(
      question,
    )
  // 后续问题只引用当前会话刚使用的公开证据，不把聊天或个人记忆拿去扩写搜索词。
  if (follow && !/(?:重新|再次|再去)(?:联网|搜索|查询)/.test(question)) {
    const last = sameChat?.turns.at(-1)
    if (!last?.evidence.length) return finish('暂无可用来源', { private: true })
    const i = numbered ? Number(numbered[1] || numbered[2]) - 1 : -1
    if (i >= last.evidence.length) return finish('来源编号无效', { private: true })
    turn.topic = 'research'
    trace.reusedFrom = last.trace.reusedFrom || last.id
    trace.at = last.trace.at
    trace.method = 'extract'
    turn.evidence = last.evidence
    trace.warnings.push('沿用上次检索资料，未重新联网查找')
    if (i >= 0) {
      const item = turn.evidence[i]
      return finish(item.title + '\n' + item.snippet + ' [' + (i + 1) + ']')
    }
  }
  const offline = avoidsWeb(question)
  const web =
    !!trace.reusedFrom ||
    (!offline &&
      (mode === 'web' ||
        mode === 'deep' ||
        (setup.autoWeb &&
          (networkIntent.test(question) || !!weatherIntent(question) || !!subjectOf(question))) ||
        (setup.autoWeb &&
          !setup.useModel &&
          factual.test(question) &&
          !isPrivateQuery(question) &&
          turn.topic === 'chat')))
  if (!offline && (web || setup.autoWeb) && needsCity(question))
    return finish('哪个城市？', { private: true })
  if (web && isPrivateQuery(question)) {
    trace.method = 'protected'
    return finish('涉及隐私，未联网', {
      private: true,
    })
  }
  if (web) turn.topic = 'research'
  const rules = temp ? [] : choose(v, turn.topic, question)
  const notes = temp ? [] : rankMemories(v, question, now)
  const modelAllowed = !offline && setup.useModel
  const memoryForModel: Memory[] = []
  if (!web && modelAllowed && setup.allowRecallToModel && !temp && setup.memory) {
    const formatOverride = /详细|简明|只说|分点|简短|长文|写.{0,4}\d+字|分步/.test(question)
    const languageOverride = /英文|英语|中文|日文|法语|韩文|德语|in English|翻译/i.test(question)
    const direct = current(v, now).filter((m) => ['style', 'language'].includes(m.slot))
    for (const m of new Set([...direct, ...notes])) {
      if ((m.slot === 'style' && formatOverride) || (m.slot === 'language' && languageOverride)) continue
      if (memoryForModel.length < 5) memoryForModel.push(m)
    }
  }
  if (web && !trace.reusedFrom) {
    const lookup = {
      deep:
        mode === 'deep' ||
        rules.some((r) => r.rule === 'sources') ||
        /对比|比较|交叉核对/.test(question),
      official: rules.some((r) => r.rule === 'official') || /官网|官方/.test(question),
    }
    const planned = planQueries(question)
    if (!planned.length) return finish('未发送查询', { private: true })
    let result
    trace.queries = planned
    try {
      result = await searchConversation(
        question,
        async (query) => {
          if (session.relay) {
            session.step?.('正在通过电脑检索公开资料')
            return readRelayReport(await relayCall(session, 'search', { query, ...lookup }))
          }
          return webSearch(query, setup, {
            ...lookup,
            key: session.searchKey,
            now,
            step: session.step,
            signal: session.signal,
            fetcher: session.fetcher,
          })
        },
        { now, step: session.step, signal: session.signal, fetcher: session.fetcher },
      )
    } catch (e) {
      if (session.signal?.aborted) throw e
      trace.method = 'unavailable'
      return finish(session.relay ? relayMessage(e) : '联网检索失败', {
        action: 'settings',
        private: true,
      })
    }
    Object.assign(trace, {
      channels: result.channels,
      queries: result.queries,
      warnings: result.warnings,
    })
    turn.evidence = result.evidence
    if (!turn.evidence.length) {
      trace.method = result.channels.some((c) => !c.ok) ? 'unavailable' : 'empty'
      return finish(trace.method === 'empty' ? '未找到相关资料' : '检索源无响应', { action: 'settings' })
    }
  }
  if (modelAllowed) {
    session.step?.('正在组织回答')
    try {
      trace.audience = await audienceFor(setup, session.relay)
      const link = web
        ? undefined
        : attachmentReference(sameChat, question, trace.audience, session.relay)
      if (!web && !link && !memoryForModel.length) session.onContext?.(trace.audience)
      const answer = await askModel(
        setup,
        session,
        question,
        sameChat,
        memoryForModel,
        rules,
        turn.evidence,
        date.toLocaleDateString('zh-CN'),
        trace,
        link,
      )
      if (link) {
        turn.mediaReference = link
        if (missingAnswer(answer)) {
          trace.method = 'recall'
          return finish(
            '先前' +
              { image: '图片描述', file: '文件摘要', voice: '语音转写' }[link.kind] +
              '摘录\n' +
              link.text,
            { private: true },
          )
        }
      }
      trace.method = web ? 'grounded' : 'model'
      trace.notes = memoryForModel.map((n) => n.id)
      trace.applied = rules.map((r) => r.id)
      return finish(answer, { private: !!link })
    } catch (error) {
      if (session.signal?.aborted) throw error
      if (session.relay && !web)
        return finish(relayMessage(error), { action: 'settings', private: true })
      if (session.relay) trace.warnings.push(relayMessage(error))
      trace.warnings.push(
        web ? '模型回答未核实，仅展示检索摘录' : '模型连接或生成未完成，请检查服务设置',
      )
    }
  }
  if (web) {
    trace.method = 'extract'
    trace.applied = rules.map((r) => r.id)
    return finish(
      extract(
        turn,
        rules.map((r) => r.rule),
      ),
    )
  }
  if (offline) return finish('未发送', { private: true })
  return finish(modelAllowed ? '模型连接失败' : '模型未连接', { action: 'settings', private: true })
}

export function commitResult(state: Vault, chatId: string, result: Result) {
  const { turn, write, volatile } = result
  if (
    result.cancelled ||
    turn.interrupted ||
    result.ledgerTopic ||
    result.attachment ||
    turn.task ||
    turn.pictures ||
    turn.files ||
    turn.mediaReference ||
    turn.temporary
  )
    return
  if (write) {
    if (!state.settings.memory) throw Error('记忆已关闭，未写入')
    const m = learn(state, write, turn.at, 'chat', {
      sourceTurn: turn.id,
      ...(turn.modality === 'voice'
        ? { media: { kind: 'voice' as const, count: 1, transcript: write } }
        : {}),
    })
    turn.trace.notes = [m.id]
  }
  if (volatile || !state.settings.history) return
  const chat = state.chats.find((c) => c.id === chatId) ?? { id: chatId, at: turn.at, turns: [] }
  if (chat.turns.some((t) => t.id === turn.id)) return
  appendTurn(chat, turn)
  state.chats = [chat, ...state.chats.filter((c) => c.id !== chat.id)].slice(0, 100)
}
