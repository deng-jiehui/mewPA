// WebKit 偶尔能取得文件名和大小，紧接着读文件却报 NotFoundError。
// 只对同一份本地文件短暂重读，不重试权限错误、转写或模型请求。
export async function localBytes(file: Blob, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      const bytes = await file.arrayBuffer()
      if (bytes.byteLength !== file.size) throw Error('文件未读取完整，请重新选择。')
      return bytes
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
      if (attempt >= 4) throw Error('暂时无法读取文件，请重新选择。')
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)))
    }
  }
}
