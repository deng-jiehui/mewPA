import { z } from 'zod'
import { NetworkError, type Fetcher } from './http'

// 用完整的累计正文更新界面。上游事件、思考字段和工具调用不进入渲染层。
export type ShowText = (text: string) => void
const answerLimit = 18000
const maxBytes = 1500000
const fragment = z.object({
  content: z.string().nullish(),
  refusal: z.literal('').nullish(),
  tool_calls: z.array(z.unknown()).max(0).nullish(),
  function_call: z.null().optional(),
})
const choiceShape = z.object({
  index: z.number().int().nonnegative().optional(),
  finish_reason: z.literal('stop').nullish(),
  delta: fragment.nullish(),
  message: fragment.nullish(),
})
function checkChoice(input: unknown) {
  const choice = choiceShape.safeParse(input)
  if (!choice.success) throw Error('回答未完成')
  const part = choice.data.delta ?? choice.data.message
  return part?.content ?? ''
}

// 如果末尾只是受保护内容的开头，先留到下一段再决定，避免跨分片透出密钥。
function visible(text: string, key: string, final = false) {
  const lower = text.toLowerCase()
  if ((key && text.includes(key)) || lower.includes('<think>') || lower.includes('</think>'))
    throw Error('模型返回内容无效')
  let keep = 0
  if (!final) {
    for (const [source, marker] of [
      [text, key],
      [lower, '<think>'],
      [lower, '</think>'],
    ]) {
      for (let i = Math.min(source.length, marker.length - 1); i > keep; i--) {
        if (source.endsWith(marker.slice(0, i))) {
          keep = i
          break
        }
      }
    }
  }
  return text.slice(0, text.length - keep).trimStart()
}

export async function streamCompletion(
  fetcher: Fetcher,
  url: string,
  headers: Record<string, string>,
  payload: object,
  onText: ShowText,
  signal?: AbortSignal,
  key = '',
  decode?: (event: Record<string, any>) => { text?: string; done?: boolean },
) {
  const ctl = new AbortController()
  const cancel = () => ctl.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, 120000)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const stopReader = () => {
    void reader?.cancel().catch(() => {})
  }
  let answer = '',
    published = '',
    done = false,
    finished = false
  function emit(text: string) {
    ctl.signal.throwIfAborted()
    text = text.trimEnd()
    if (!text || text === published) return
    published = text
    onText(text)
  }
  function append(text: string) {
    if (!text) return
    if (finished || answer.length + text.length > answerLimit) throw Error('回答异常或过长')
    answer += text
    emit(visible(answer, key))
  }
  function consume(data: string) {
    if (data.trim() === '[DONE]') {
      done = true
      return
    }
    if (!data.trim()) return
    const event = JSON.parse(data)
    if (decode) {
      const item = decode(event)
      append(item.text ?? '')
      if (item.done) finished = done = true
      return
    }
    if (event?.error || !Array.isArray(event?.choices)) throw Error('模型流异常')
    const choice = event.choices.find(
      (c: { index?: number } | null) => c?.index === 0 || c?.index == null,
    )
    if (choice) {
      append(checkChoice(choice))
      if (choice.finish_reason === 'stop') finished = true
    }
  }
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { ...headers, Accept: 'text/event-stream, application/json' },
      body: JSON.stringify({ ...payload, stream: true }),
      signal: ctl.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new NetworkError(response.status, '服务返回 HTTP ' + response.status)
    }
    if (!response.body || Number(response.headers.get('content-length')) > maxBytes) {
      void response.body?.cancel().catch(() => {})
      throw Error('响应为空或过大')
    }
    reader = response.body.getReader()
    ctl.signal.addEventListener('abort', stopReader, { once: true })
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let size = 0,
      buffer = '',
      fields: string[] = []
    let isEvent = /text\/event-stream/i.test(response.headers.get('content-type') || '')
    function line(s: string) {
      if (s === '') {
        if (fields.length) consume(fields.join('\n'))
        fields = []
      } else if (s.startsWith('data:')) fields.push(s.slice(5).replace(/^ /, ''))
    }
    while (!done) {
      ctl.signal.throwIfAborted()
      const chunk = await reader.read()
      ctl.signal.throwIfAborted()
      size += chunk.value?.byteLength ?? 0
      if (size > maxBytes) throw Error('响应过大')
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      if (!isEvent && /^\s*(?:data:|:|event:)/.test(buffer)) isEvent = true
      if (isEvent) {
        let start = 0
        for (let i = 0; i < buffer.length && !done; i++) {
          if (buffer[i] !== '\n' && buffer[i] !== '\r') continue
          if (buffer[i] === '\r' && i + 1 === buffer.length && !chunk.done) break
          line(buffer.slice(start, i))
          if (buffer[i] === '\r' && buffer[i + 1] === '\n') i++
          start = i + 1
        }
        buffer = buffer.slice(start)
      }
      if (chunk.done) break
    }
    if (isEvent) {
      if (!done) {
        if (buffer) line(buffer)
        line('')
      }
      if (!done && !finished) throw Error('回答途中断开')
    } else {
      // 有些兼容服务忽略 stream 并直接返回 JSON。只取当前响应，不能重复计费。
      const data = JSON.parse(buffer)
      if (data?.error) throw Error('模型错误')
      if (decode) consume(buffer)
      else append(checkChoice(data?.choices?.[0]))
    }
    if (decode && !finished) throw Error('工具回复未完成')
    const final = visible(answer, key, true).trim()
    if (!final) throw Error('模型缺少正文')
    emit(final)
    return final
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    ctl.signal.removeEventListener('abort', stopReader)
    if (reader) {
      stopReader()
      reader.releaseLock()
    }
  }
}
