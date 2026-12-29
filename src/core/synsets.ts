import { frameBudget, type Checkpoint } from './indexing'

// 词网只扩展检索词，不把替换文本写回用户的话，也不传播多跳同义关系。
const version = '661c5050a8776fe799a9c8356b5e03ddb0010ded52a78a2cee600f1b49355b9f'
const header = '-- COW-SYNSETS-1 --\n'
let table = new Map<string, string[][]>()
export async function installSynsets(data: Uint8Array<ArrayBuffer>, checkpoint?: Checkpoint) {
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  if (fingerprint !== version) throw Error('词网文件校验失败')
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(data)
  const offset = raw.indexOf(header)
  if (offset < 0) throw Error('词网格式不受支持')
  const map = new Map<string, string[][]>()
  let count = 0
  for (const line of raw
    .slice(offset + header.length)
    .trimEnd()
    .split('\n')) {
    const words = line.split('\t')
    for (const w of words) {
      const rows = map.get(w) ?? []
      rows.push(words)
      map.set(w, rows)
    }
    if (++count % 128 === 0) {
      const pause = checkpoint?.()
      if (pause) await pause
    }
  }
  table = map
}
export const hasSynsets = () => table.size > 0
export async function loadSynsets() {
  const r = await fetch('./synsets.txt', { credentials: 'omit', redirect: 'error' })
  if (!r.ok) throw Error('本机词网不可用')
  await installSynsets(new Uint8Array(await r.arrayBuffer()), frameBudget())
}
const common =
  /^(?:什么|为什么|东西|一些|哪些|这个|那个|这里|那里|现在|时候|今天|可以|怎么|有没有|之前|以前|自己|本次|相关|内容|分别|根据|回答|需要|刚才|说明|开始|最后|我们|问题|应该|要求|资料|地方|名字|情况|只要|给出|哪里|位置|知道|多少|时候|信息|告诉|一个|哪个|几个|以及|提供|不必|不要|发现|使用|没有|一次|名称|展示|做法|怎样|沿用|继续|处理|整理|进度|完整|记得|上次|如下|时间|前面|还是|用户|颜色|是否|之前|帮忙|最近|其他|后面|哪儿|以上|这次|such|and|the|are|for|what|who|where|from|our|your|were|this|that|was|last|need|with|them|said|previous|much)$/i
export function contentWord(word: string) {
  return word.length >= 2 && !common.test(word) && !/^\d+$/.test(word)
}

export function expansions(query: string) {
  const groups = new Map<string, number>()
  if (!table.size) return groups
  const text = query.normalize('NFKC').slice(0, 600)
  for (const [seq] of text.matchAll(/[\u3400-\u9fff]{2,}/g)) {
    for (let at = 0; at < seq.length - 1; at++) {
      for (let end = Math.min(seq.length, at + 8); end >= at + 2; end--) {
        const word = seq.slice(at, end),
          matches = table.get(word)
        if (!matches || matches.length > 4 || !contentWord(word)) continue
        for (const words of matches) {
          const weight = 1 / Math.sqrt(matches.length * (1 + (words.length - 2) / 4))
          for (const alternate of words)
            if (contentWord(alternate) && !text.includes(alternate)) {
              groups.set(alternate, Math.max(groups.get(alternate) ?? 0, weight))
            }
        }
        break
      }
      if (groups.size >= 40) return groups
    }
  }
  return groups
}
export function expansionMatch(group: Map<string, number>, text: string) {
  let best = 0
  for (const [token, weight] of group) if (text.includes(token)) best = Math.max(best, weight)
  return best
}
