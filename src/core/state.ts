export type Mode = 'auto' | 'web' | 'deep'
export type Topic = 'chat' | 'research' | 'writing' | 'plan'
export type Habit = 'brief' | 'detail' | 'steps' | 'sources' | 'official'
export type Source = 'manual' | 'chat' | 'confirmed' | 'import'
export type NoteType = 'profile' | 'preference' | 'goal' | 'fact'
export type MediaKind = 'image' | 'file' | 'voice'
export type MediaNote = { kind: MediaKind; count: number; thumbnails?: string[]; transcript?: string }
export interface Memory {
  media?: MediaNote
  id: string
  family: string
  text: string
  slot: string
  type: NoteType
  created: number
  ended?: number
  until?: number
  source: Source
  sourceTurn?: string
  pinned: boolean
}
export interface Evidence {
  url: string
  title: string
  host: string
  snippet: string
  engine: string
  date?: string
  kind: 'excerpt' | 'summary' | 'paper' | 'news'
}
export interface ContextUse {
  recent: number
  summarized: number
  recalled: number
  archived: number
  clipped: number
  retained?: number
  historyChars?: number
  sentChars?: number
}
export interface Trace {
  fileTools?: {
    name: import('./fileToolWire').FileTool
    file?: number
    chars: number
    error?: boolean
  }[]
  financial?: boolean
  audience?: string
  context?: ContextUse
  paired?: boolean
  reusedFrom?: string
  queries: string[]
  channels: { name: string; count: number; ok: boolean }[]
  at: number
  notes: string[]
  applied: string[]
  warnings: string[]
  method: 'device' | 'recall' | 'extract' | 'model' | 'grounded' | 'empty' | 'unavailable' | 'protected'
}
export type MediaReference = { id: string; kind: MediaKind; text: string }
export interface Turn {
  interrupted?: 'stopped' | 'failed'
  retryMode?: Mode
  retryReceipt?: boolean
  retryAudio?: boolean
  mediaReference?: MediaReference
  modality?: MediaKind
  temporary?: boolean
  files?: import('./chatFiles').ChatFile[]
  fileScope?: 'summary' | 'full' | 'excerpt'
  pictures?: string[]
  task?: import('../actions/device').DeviceAction | import('../actions/ledger').LedgerPlan
  id: string
  at: number
  question: string
  answer: string
  topic: Topic
  evidence: Evidence[]
  trace: Trace
  action?: 'ledger' | 'settings' | 'memory' | 'remember' | 'history' | 'clear'
  suggestion?: string
  suggestedState?: 'saved' | 'dismissed'
  localOnly?: boolean
  feedback?: 'ok' | 'bad' | Habit
}
export interface DigestTurn {
  modality?: MediaKind
  id: string
  audience: string
  at: number
  q: string
  a: string
  web?: boolean
}
export interface ArchivePage {
  audience: string
  count: number
  bytes: number
  data: string
}
export interface ArchiveStore {
  pages: ArchivePage[]
  pending: DigestTurn[]
}
export interface Chat {
  attachmentIds?: string[]
  activeAttachment?: string
  retained?: ArchiveStore
  archive?: DigestTurn[]
  id: string
  at: number
  turns: Turn[]
}
export interface Routine {
  id: string
  topic: Topic
  rule: Habit
  stage: 'trial' | 'active' | 'paused' | 'superseded' | 'reverted'
  created: number
  prior?: string
  evidence: string[]
  successes: string[]
  failures: string[]
}
export interface Settings {
  fileTools?: boolean
  nickname: string
  memory: boolean
  evolve: boolean
  history: boolean
  allowRecallToModel: boolean
  useModel: boolean
  model: string
  endpoint: string
  search: 'public' | 'searxng' | 'tavily'
  indexUrl: string
  newsFeeds?: string[]
  autoWeb: boolean
}
export interface Vault {
  version: 1
  revision: number
  settings: Settings
  chats: Chat[]
  memories: Memory[]
  routines: Routine[]
}
export const uid = () => crypto.randomUUID()
export const emptyTrace = (now: number): Trace => ({
  queries: [],
  channels: [],
  at: now,
  notes: [],
  applied: [],
  warnings: [],
  method: 'device',
})
export function fresh(): Vault {
  return {
    version: 1,
    revision: 0,
    settings: {
      nickname: '',
      memory: true,
      evolve: true,
      history: true,
      allowRecallToModel: false,
      useModel: false,
      model: '',
      endpoint: '',
      search: 'public',
      indexUrl: '',
      autoWeb: true,
    },
    chats: [],
    memories: [],
    routines: [],
  }
}
