import { useState } from 'react'
import { FileSpreadsheet, Send, Wallet } from 'lucide-react'
import type { LedgerConsent, LedgerPreview } from '../core/ledgerChat'
import { Sheet } from './kit'
import { DocumentText } from './DocumentText'

interface Review {
  data: LedgerPreview
  decide: (allowed: LedgerConsent) => void
}

function ConfirmLedger({ data, decide }: Review) {
  const file = data.source === '账单文件'
  const rebind = data.source === '已有附件'
  const [full, setFull] = useState(!!data.fullText && !data.summaryOnly)
  const Icon = file ? FileSpreadsheet : Wallet
  return (
    <Sheet
      title={rebind ? '重新授权附件' : file ? '核对账单文件' : '核对月簿'}
      onClose={() => decide(false)}
    >
      <div className={'ledger-review' + (file ? ' statement-review' : '')}>
        <div className="ledger-destination">
          <Icon size={20} />
          <div>
            <strong>{data.model}</strong>
            <small>{data.host}</small>
          </div>
        </div>
        <div className="ledger-review-question">{data.question}</div>
        {rebind && (
          <p className="fine">
            配对或模型已更换。允许新连接按之前的范围使用以下附件吗？不会附加旧问答。
          </p>
        )}
        {data.fullText && (
          <div role="group" aria-label="本次发送范围" className="file-tabs">
            <button type="button" aria-pressed={full} onClick={() => setFull(true)}>
              整表
            </button>
            <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>
              仅汇总
            </button>
          </div>
        )}
        {full && data.fullText ? (
          <>
            <div className="document-line">
              <strong>含对方、备注和单号</strong>
              <small>{data.fullText.length.toLocaleString('zh-CN')} 字</small>
            </div>
            <DocumentText text={data.fullText} rows />
            <details className="review-extra">
              <summary>{data.fileTools ? '可查询的核算结果' : '附带核算结果'}</summary>
              <div className="ledger-preview">{data.text}</div>
            </details>
          </>
        ) : (
          <div className="ledger-preview" aria-label="待发送数据">
            {data.text}
          </div>
        )}
        {file && (
          <small className="review-scope">
            {data.fileTools ? '按需读取，追问沿用' : '本对话追问将沿用'}
            {full ? '整表' : '这份汇总'}，可随时停止引用。
          </small>
        )}
        <div className="ledger-review-actions">
          <button className="soft-btn" onClick={() => decide(false)}>
            取消
          </button>
          <button className="primary" onClick={() => decide(full ? 'full' : true)}>
            <Send size={16} />
            {rebind
              ? '允许引用'
              : file
                ? full
                  ? data.fileTools
                    ? '授权整表'
                    : '发送整表'
                  : data.fileTools
                    ? '授权汇总'
                    : '发送汇总'
                : '确认发送'}
          </button>
        </div>
      </div>
    </Sheet>
  )
}

// 新文件、变更范围或查询本机月簿时才请求确认。关闭、返回和切换对话均视为取消。
export function useLedgerReview() {
  const [review, setReview] = useState<Review>()
  function request(data: LedgerPreview, signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve(false)
    return new Promise<LedgerConsent>((resolve) => {
      let finished = false
      const abort = () => decide(false)
      function decide(yes: LedgerConsent) {
        if (finished) return
        finished = true
        signal.removeEventListener('abort', abort)
        setReview(undefined)
        resolve(signal.aborted ? false : yes)
      }
      signal.addEventListener('abort', abort, { once: true })
      setReview({ data, decide })
    })
  }
  const sheet = review && <ConfirmLedger {...review} />
  return { request, sheet }
}
