// 仅用于已选择的文件。普通对话、检索和历史压缩仍使用各自原来的限制。
export const fileChars = 250_000
export const documentLimits = {
  message: fileChars + 512,
  total: fileChars + 12_000,
  bytes: 840_000,
  parts: 5,
}
export class FileDeliveryError extends Error {}

export function longDocument(messages: { content: string }[]) {
  const count = messages.reduce((n, m) => n + m.content.length, 0)
  const bytes = new TextEncoder().encode(JSON.stringify(messages)).length
  if (
    count > documentLimits.total ||
    bytes > documentLimits.bytes - 512 ||
    messages.some((m) => m.content.length > documentLimits.message)
  )
    throw new FileDeliveryError('文件过长，请拆分或改用节选')
  return count > 22_000 || bytes > 65_000 || messages.some((m) => m.content.length > 16_000)
}
