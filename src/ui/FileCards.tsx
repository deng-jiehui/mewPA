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
import { displaySize, excerpts, excerptRequested, fileBudgets, type ChatFile } from '../core/chatFiles'
import { Sheet } from './kit'
import type { Turn } from '../core/state'
import { DocumentText } from './DocumentText'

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
  scope?: Turn['fileScope']
  onDemand?: boolean
  chooseExcerpt?: (selected: boolean) => void
}
export function FileCards({
  files,
  question,
  busy,
  remove,
  reuse,
  scope,
  chooseExcerpt,
  onDemand,
}: Props) {
  const [index, setIndex] = useState<number>()
  const [showOriginal, setShowOriginal] = useState(false)
  const shortened = scope ? scope === 'excerpt' : excerptRequested(files, question)
  const forced = excerptRequested([], question)
  const limits = fileBudgets(files)
  const chosen = index === undefined ? undefined : files[index]
  const variable =
    chosen && index !== undefined && !chosen.statement && chosen.text.length > limits[index]
  const preview = useMemo(
    () =>
      index !== undefined && variable && shortened && !showOriginal
        ? excerpts(files, question)[index]
        : undefined,
    [index, files, question, variable, shortened, showOriginal],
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
                setShowOriginal(false)
              }}
            >
              <Mark file={f} />
              <span className="file-details">
                <b dir="auto">{f.name}</b>
                <small>
                  {f.format.toUpperCase()} · {displaySize(f.size)} ·{' '}
                  {f.statement ? (
                    <em>
                      {scope === 'full'
                        ? onDemand
                          ? '已授权整表'
                          : '已发整表'
                        : scope === 'summary'
                          ? onDemand
                            ? '仅限汇总'
                            : '仅发汇总'
                          : '账单 · ' + f.statement.rows.length + ' 笔'}
                    </em>
                  ) : f.text.length > limits[i] && shortened ? (
                    <em>{scope ? (onDemand ? '仅限节选' : '已发节选') : '按问题节选'}</em>
                  ) : (
                    <em>
                      {onDemand ? '按需读取' : scope ? '已发全文' : '全文'} ·{' '}
                      {f.text.length.toLocaleString('zh-CN')} 字
                    </em>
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
          {files.some((f) => f.statement) ? '重新选择范围' : '重新添加'}
          <ArrowUpRight size={15} />
        </button>
      )}
      {chosen && (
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
          {variable && ((draft && chooseExcerpt) || shortened) && (
            <div className="file-tabs" role="group" aria-label={draft ? '发送范围' : '查看内容'}>
              {draft && chooseExcerpt ? (
                <>
                  <button
                    type="button"
                    disabled={forced}
                    aria-pressed={!shortened}
                    onClick={() => chooseExcerpt(false)}
                  >
                    全文
                  </button>
                  <button type="button" aria-pressed={shortened} onClick={() => chooseExcerpt(true)}>
                    节选
                  </button>
                </>
              ) : shortened ? (
                <>
                  <button
                    type="button"
                    aria-pressed={!showOriginal}
                    onClick={() => setShowOriginal(false)}
                  >
                    本轮节选
                  </button>
                  <button
                    type="button"
                    aria-pressed={showOriginal}
                    onClick={() => setShowOriginal(true)}
                  >
                    原文
                  </button>
                </>
              ) : null}
            </div>
          )}
          {chosen.statement ? (
            <small>
              {scope === 'full'
                ? onDemand
                  ? '可按需查询整表'
                  : '本轮已发送整表'
                : scope === 'summary'
                  ? '仅限汇总 · 下方为本机原表'
                  : '发送前核对范围'}
            </small>
          ) : (
            chosen.note && <small>{chosen.note}</small>
          )}
          <DocumentText
            key={String(shortened && !showOriginal)}
            text={preview?.content ?? chosen.text}
            rows={!!chosen.statement}
          />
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
