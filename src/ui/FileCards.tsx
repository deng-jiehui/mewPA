import { useMemo, useState } from 'react'
import {
  ArrowUpRight,
  CheckCheck,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Files,
  ListChecks,
  Presentation,
  ScanText,
  X,
} from 'lucide-react'
import { displaySize, excerpts, fileBudgets, type ChatFile } from '../core/chatFiles'
import { Sheet } from './kit'

const table = ['csv', 'tsv', 'xlsx']
function Mark({ file }: { file: ChatFile }) {
  const Icon = table.includes(file.format)
    ? FileSpreadsheet
    : file.format === 'pptx'
      ? Presentation
      : FileText
  return (
    <span aria-hidden className={'file-mark' + (table.includes(file.format) ? ' mint' : '')}>
      <Icon size={22} />
    </span>
  )
}
interface Props {
  files: ChatFile[]
  question: string
  busy: boolean
  remove?: (i: number) => void
  reuse?: () => void
}
export function FileCards({ files, question, busy, remove, reuse }: Props) {
  const [index, setIndex] = useState<number>()
  const [full, setFull] = useState(false)
  const limits = fileBudgets(files)
  const chosen = index === undefined ? undefined : files[index]
  const preview = useMemo(
    () => (index === undefined ? undefined : excerpts(files, question)[index]),
    [index, files, question],
  )
  const draft = !!remove
  return (
    <div className={'file-cards ' + (draft ? 'file-staged' : 'file-sent')}>
      <div className="file-list" aria-label={draft ? '待发送文件' : '本轮附件'}>
        {files.map((f, i) => (
          <div className="file-row" key={i}>
            <button
              type="button"
              aria-label={'预览文件 ' + f.name}
              onClick={() => {
                setIndex(i)
                setFull(false)
              }}
            >
              <Mark file={f} />
              <span className="file-details">
                <b dir="auto">{f.name}</b>
                <small>
                  {f.format.toUpperCase()} · {displaySize(f.size)} ·{' '}
                  {f.text.length > limits[i] ? (
                    <em>按问题节选</em>
                  ) : (
                    f.text.length.toLocaleString('zh-CN') + ' 字'
                  )}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
            {remove && (
              <button
                type="button"
                aria-label={'移除文件 ' + f.name}
                disabled={busy}
                onClick={() => remove(i)}
                className="file-remove"
              >
                <X size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      {reuse && (
        <button type="button" className="file-reuse" disabled={busy} onClick={reuse}>
          用{files.length > 1 ? '这些' : '这份'}文件追问
          <ArrowUpRight size={15} />
        </button>
      )}
      {chosen && preview && (
        <Sheet title="文件预览" onClose={() => setIndex(undefined)}>
          <div className="file-title">
            <Mark file={chosen} />
            <div>
              <b dir="auto">{chosen.name}</b>
              <small>
                {displaySize(chosen.size)} · 提取 {chosen.text.length.toLocaleString('zh-CN')} 字
              </small>
            </div>
          </div>
          {preview.partial && (
            <div className="file-tabs">
              <button aria-pressed={!full} onClick={() => setFull(false)}>
                {draft ? '本次发送' : '已发送节选'}
              </button>
              <button aria-pressed={full} onClick={() => setFull(true)}>
                提取全文
              </button>
            </div>
          )}
          <p className="fine">
            {preview.partial
              ? draft
                ? '文件较长，仅发送按问题选出的节选。修改提问后，节选会随之调整。'
                : '这次只发送了节选。'
              : draft
                ? '发送时会把文件名和以下文字交给模型，请先检查隐私信息。'
                : '本次已发送文件名和以下提取文字。'}
            {chosen.note}
          </p>
          <pre key={String(full)} className="file-text" tabIndex={0}>
            {full ? chosen.text : preview.content}
          </pre>
          <button className="primary" type="button" onClick={() => setIndex(undefined)}>
            完成
          </button>
        </Sheet>
      )}
    </div>
  )
}
export function FileStart({ count, suggest }: { count: number; suggest: (s: string) => void }) {
  const several = count > 1
  const actions = [
    {
      label: '总结重点',
      text: '请总结' + (several ? '各份文件' : '这份文件') + '的主要内容，列出关键数字和结论。',
      icon: ScanText,
    },
    {
      label: several ? '对比差异' : '提取待办',
      text: several
        ? '请逐项对比这些文件的异同，标出每项结论来自哪份文件。'
        : '请整理文件中的待办、负责人和截止日期，未提及的项目请标明。',
      icon: several ? Files : ListChecks,
    },
    {
      label: '检查问题',
      text: '请检查文件中是否有前后不一致或需要进一步确认的内容，并指出对应位置。',
      icon: CheckCheck,
    },
  ]
  return (
    <section className="file-start">
      <div className="file-emblem">
        <FileText size={30} strokeWidth={1.6} />
      </div>
      <h2>想从文件中了解什么？</h2>
      <p>已在本机读取 {count} 份文件，点击下方文件可预览。</p>
      <div>
        {actions.map(({ label, text, icon: Icon }) => (
          <button type="button" key={label} onClick={() => suggest(text)}>
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
    </section>
  )
}
