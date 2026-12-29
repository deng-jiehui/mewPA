import { unzipSync } from 'fflate'
import { maxExtracted, type ExtractedText } from './chatFiles'

// 只从随应用发布的固定字表读取映射。PDF 中的地址不会成为请求目标。
class BundledMaps {
  private data?: Promise<Uint8Array>
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    if (kind !== 'cMapUrl' || !/^[A-Za-z0-9_-]+\.bcmap$/.test(filename)) throw Error('未提供此字体资源')
    this.data ??= fetch(new URL('pdf-cmaps.bin', document.baseURI), {
      credentials: 'omit',
      redirect: 'error',
    }).then(async (response) => {
      if (!response.ok) throw Error('缺少 PDF 字表')
      return new Uint8Array(await response.arrayBuffer())
    })
    const bytes = unzipSync(await this.data, { filter: (entry) => entry.name === filename })[filename]
    if (!bytes) throw Error('PDF 字表不完整')
    return bytes
  }
}
export async function readPdf(data: Uint8Array, signal?: AbortSignal): Promise<ExtractedText> {
  signal?.throwIfAborted()
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (typeof window !== 'undefined') {
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    pdf.GlobalWorkerOptions.workerSrc = worker.default
  }
  signal?.throwIfAborted()
  const task = pdf.getDocument({
    data,
    useWorkerFetch: false,
    BinaryDataFactory: BundledMaps,
    disableFontFace: true,
    enableXfa: false,
    useWasm: false,
    verbosity: 0,
    maxImageSize: 1,
  })
  const stop = () => {
    void task.destroy().catch(() => {})
  }
  signal?.addEventListener('abort', stop, { once: true })
  let total = 0,
    empty = 0
  const pages: string[] = []
  try {
    const doc = await task.promise
    if (doc.numPages > 200) throw Error('PDF 超过 200 页，请先拆分再选择。')
    for (let i = 1; i <= doc.numPages; i++) {
      signal?.throwIfAborted()
      const page = await doc.getPage(i)
      try {
        const text = await page.getTextContent()
        const parts: string[] = []
        let y: number | undefined
        for (const item of text.items) {
          if (!('str' in item)) continue
          const row = item.transform[5]
          if (y !== undefined && Math.abs(row - y) > Math.max(2, item.height * 0.65)) parts.push('\n')
          parts.push(item.str)
          if (item.hasEOL) parts.push('\n')
          y = item.hasEOL ? undefined : row
        }
        const content = parts.join('').trim()
        if (!content) {
          empty++
          continue
        }
        total += content.length
        if (total > maxExtracted) throw Error('PDF 文字过长，请拆分后再选择。')
        pages.push('【第 ' + i + ' 页】\n' + content)
      } finally {
        page.cleanup()
      }
    }
    if (!pages.length) throw Error('没有提取到文字。扫描件请把需要的页面截图，用「图片」发送。')
    const note = '只提取文字层，不含图像。' + (empty ? empty + ' 页没有可读文字。' : '')
    return { text: pages.join('\n\n'), note }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof Error) {
      if (error.name === 'PasswordException') throw Error('PDF 已加密，请先自行解锁副本再选择。')
      if (/^(?:PDF 超过|PDF 文字过长|没有提取到文字)/.test(error.message)) throw error
    }
    throw Error('PDF 无法读取，请检查文件是否完整，或另存为文本后重试。')
  } finally {
    signal?.removeEventListener('abort', stop)
    await task.destroy().catch(() => {})
  }
}
