import { useState } from 'react'
import { Send, Wallet } from 'lucide-react'
import type { LedgerPreview } from '../core/ledgerChat'
import { Sheet } from './kit'

interface Review {
  data: LedgerPreview
  decide: (allowed: boolean) => void
}

// 每次请求独立确认。关闭、返回和切换对话均视为取消，不记住授权。
export function useLedgerReview() {
  const [review, setReview] = useState<Review>()
  function request(data: LedgerPreview, signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      let finished = false
      const abort = () => decide(false)
      function decide(yes: boolean) {
        if (finished) return
        finished = true
        signal.removeEventListener('abort', abort)
        setReview(undefined)
        resolve(yes && !signal.aborted)
      }
      signal.addEventListener('abort', abort, { once: true })
      setReview({ data, decide })
    })
  }
  const sheet = review && (
    <Sheet
      title={review.data.source === '账单文件' ? '核对账单文件' : '核对月簿'}
      onClose={() => review.decide(false)}
    >
      <div className="ledger-review">
        <div className="ledger-destination">
          <Wallet size={20} />
          <div>
            <strong>{review.data.model}</strong>
            <small>{review.data.host}</small>
          </div>
        </div>
        <div className="ledger-review-question">{review.data.question}</div>
        <div className="ledger-preview" aria-label="待发送数据">
          {review.data.text}
        </div>
        <div className="ledger-review-actions">
          <button className="soft-btn" onClick={() => review.decide(false)}>
            取消
          </button>
          <button className="primary" onClick={() => review.decide(true)}>
            <Send size={16} />
            确认发送
          </button>
        </div>
      </div>
    </Sheet>
  )
  return { request, sheet }
}
