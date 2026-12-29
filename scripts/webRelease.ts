import { createHash, createPublicKey, sign, type KeyObject } from 'node:crypto'

// 与安卓 WebUpdate 的清单格式保持一致，更新通道不接受任意路径或原生可执行文件。
export const supportedPath = (name: string) =>
  /^(?:index\.html|words\.bin|pdf-cmaps\.bin|synsets\.txt|manifest\.webmanifest|(?:MODEL-NOTICE|THIRD-PARTY)\.txt|icons\/(?:friend\.svg|mark\.svg|icon-\d+\.png)|assets\/[a-zA-Z0-9][\w.-]*-[\w-]{8}\.(?:m?js|css))$/.test(
    name,
  ) &&
  !name.includes('..') &&
  name.length <= 160
export const webDigest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export function descriptor(version: string, minimum: number, build: string, files: Map<string, Buffer>) {
  if (
    !/^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,2})){2}(?:-preview\.[1-9]\d{0,2})?$/.test(version) ||
    version.endsWith('-preview.999') ||
    !/^[0-9a-f]{18}$/.test(build) ||
    !Number.isInteger(minimum) ||
    minimum < 1 ||
    minimum > 9999
  )
    throw Error('无效的应用版本')
  if (!files.has('index.html') || files.size > 128) throw Error('发布清单不完整')
  const output = ['mewPA-web/1', version, String(minimum), build]
  let size = 0
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name)!
    size += bytes.length
    if (
      !supportedPath(name) ||
      bytes.length === 0 ||
      bytes.length > 16 * 1024 * 1024 ||
      size > 32 * 1024 * 1024
    )
      throw Error('不支持的资源 ' + name)
    output.push(webDigest(bytes) + ' ' + bytes.length + ' ' + name)
  }
  return output.join('\n') + '\n'
}

export function signedUpdate(manifest: string, key: KeyObject, pinned: string) {
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64')
  if (key.asymmetricKeyType !== 'rsa' || publicKey !== pinned.trim())
    throw Error('更新签名与安卓安装包不匹配')
  return sign('RSA-SHA256', Buffer.from(manifest), key).toString('base64') + '\n' + manifest
}
