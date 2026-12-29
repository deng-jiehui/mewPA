import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'

// 只给预览分页。保留换行、空单元格和代理对，发送时始终使用原来的完整字符串。
export function documentPages(text: string) {
  const pages: string[] = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 6000)
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end - 1) + 1
      if (line - start >= 4200) end = line
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    pages.push(text.slice(start, end))
    start = end
  }
  return pages
}

export function DocumentText({ text, rows = false }: { text: string; rows?: boolean }) {
  const pages = useMemo(() => documentPages(text), [text])
  const [index, go] = useState(0)
  const last = pages.length - 1
  const current = Math.min(index, last)
  return (
    <div className="document-preview">
      <pre className="file-text document-body" tabIndex={0} dir="auto" key={current}>
        {rows
          ? pages[current].match(/[^\n]*\n|[^\n]+$/g)?.map((line, i) => (
              <span className="document-row" key={i}>
                {line}
              </span>
            ))
          : pages[current]}
      </pre>
      {pages.length > 1 && (
        <div className="document-pager" role="group" aria-label="预览分页">
          <button type="button" aria-label="首页" disabled={!current} onClick={() => go(0)}>
            <ChevronsLeft size={18} />
          </button>
          <button type="button" aria-label="上一页" disabled={!current} onClick={() => go(current - 1)}>
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {current + 1} / {pages.length}
          </span>
          <button
            type="button"
            aria-label="下一页"
            disabled={current === last}
            onClick={() => go(current + 1)}
          >
            <ChevronRight size={18} />
          </button>
          <button type="button" aria-label="末页" disabled={current === last} onClick={() => go(last)}>
            <ChevronsRight size={18} />
          </button>
        </div>
      )}
    </div>
  )
}
