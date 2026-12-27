export function cleanText(raw: string) {
  return raw
    .replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(
      /&(?:nbsp|amp|quot|lt|gt|#39);/gi,
      (m) =>
        ({ '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#39;': "'" })[m] ||
        ' ',
    )
    .replace(/\[\s*[sS]?\d+\s*\]|[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export function safeLink(raw: string) {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase().replace(/\.$/, '')
    if (
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password ||
      u.port ||
      !host.includes('.') ||
      /^\d+(?:\.\d+){3}$|[:\[\]]|\.(local|localhost|internal|lan|home)$/.test(host) ||
      raw.length > 1700
    )
      return null
    u.hash = ''
    for (const key of [...u.searchParams.keys()])
      if (/^(utm_.+|fbclid|gclid|msclkid|ref_src)$/i.test(key)) u.searchParams.delete(key)
    return u.href
  } catch {
    return null
  }
}
export function domainKey(raw: string) {
  const parts = raw.toLowerCase().split('.')
  const count = /\.(com|net|org|gov|edu|ac|co)\.(hk|tw|cn|uk|jp|kr|sg|au|nz|br|in)$/.test(raw) ? 3 : 2
  return parts.slice(-count).join('.')
}
