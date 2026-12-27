// 本地词向量只做相关性检索。文件不含脚本；从应用自身读取，不发送查询和原文。
const VERSION = 'a686164bd5a3259791c5bbf30c4748bf8a787f103d3842067a08140e2b79182b'
const DIM = 256
const stop =
  /^(?:我|的|在|了|和|是|有|个|想|吗|你|一|请|什么|怎么|一下|喜欢|之前|告诉|已经|可以|平时|帮|关于|需要|哪些|一个|哪|还|也|能|要|the|what|and|was|with|are|can|for|you)$/

export class LocalEncoder {
  private index = new Map<string, number>()
  private bytes: DataView
  get size() {
    return this.index.size
  }
  constructor(data: Uint8Array) {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    if (data.byteLength < 12 || decoder.decode(data.subarray(0, 8)) !== 'MEWPA01\n')
      throw Error('词向量版本不匹配')
    this.bytes = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const count = this.bytes.getUint32(8, true)
    if (count > 60000 || data.byteLength < 12 + count * (DIM + 6)) throw Error('词向量内容损坏')
    let offset = 12
    for (let i = 0; i < count; i++) {
      const size = data[offset++]
      if (!size || offset + size + DIM + 4 > data.byteLength) throw Error('词向量偏移不正确')
      const token = decoder.decode(data.subarray(offset, offset + size))
      offset += size
      this.index.set(token, offset)
      offset += DIM + 4
    }
    if (offset !== data.byteLength || this.index.size !== count) throw Error('无效的词向量文件')
  }
  encode(text: string) {
    const out = new Float32Array(DIM)
    const known = new Set<string>()
    for (const [part] of text
      .normalize('NFKC')
      .toLowerCase()
      .slice(0, 1024)
      .matchAll(/[\u3400-\u9fff]+|[a-z]+/g)) {
      for (let i = 0; i < part.length;) {
        let end = Math.min(i + 9, part.length)
        const latin = part.charCodeAt(i) < 128
        if (latin) end = part.length
        if (!latin) while (end > i + 1 && !this.index.has(part.slice(i, end))) end--
        const token = part.slice(i, end)
        i = end
        const pos = this.index.get(token)
        if (!pos || known.has(token) || stop.test(token)) continue
        known.add(token)
        const scale = this.bytes.getFloat32(pos, true)
        for (let j = 0; j < DIM; j++) out[j] += scale * this.bytes.getInt8(pos + 4 + j)
      }
    }
    const length = Math.hypot(...out)
    if (length) for (let i = 0; i < DIM; i++) out[i] /= length
    return out
  }
}

export function similar(a: Float32Array, b: Float32Array) {
  let dot = 0
  for (let i = 0; i < DIM; i++) dot += a[i] * b[i]
  return Math.max(-1, Math.min(1, dot))
}
let active: LocalEncoder | undefined
export const availableEncoder = () => active
export async function installEncoder(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  if (Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('') !== VERSION)
    throw Error('本地语义表校验失败')
  active = new LocalEncoder(bytes)
}
export async function loadEncoder() {
  const response = await fetch('./words.bin', { credentials: 'omit', redirect: 'error' })
  if (!response.ok) throw Error('语义检索不可用')
  await installEncoder(new Uint8Array(await response.arrayBuffer()))
}
