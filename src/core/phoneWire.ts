import { base64url, EncryptJWT, jwtDecrypt } from 'jose'
import { z } from 'zod'
import { readJSON, type Fetcher } from './http'

// 隧道仅转发 JWE；扫码所得随机值在两端导入为不可导出的 AES 密钥。
const type = 'mewpa-phone+jwt'
export function channelKey(invite: string) {
  if (!/^mew_i1_[\w-]{43}$/.test(invite)) throw Error('配对凭证无效')
  return crypto.subtle.importKey(
    'raw',
    new Uint8Array(base64url.decode(invite.slice(7))),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  )
}
export async function seal(key: CryptoKey, source: 'phone' | 'computer', id: string, content: unknown) {
  return new EncryptJWT({ content })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: type })
    .setIssuer(source)
    .setAudience('mewpa-pair-v1')
    .setJti(id)
    .setIssuedAt()
    .setExpirationTime('2m')
    .encrypt(key)
}
export async function openFrame(
  key: CryptoKey,
  from: 'phone' | 'computer',
  data: unknown,
  expectedId?: string,
) {
  const { frame } = z
    .strictObject({ frame: z.string().max(from === 'phone' ? 3550000 : 170000) })
    .parse(data)
  const { payload } = await jwtDecrypt(frame, key, {
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    typ: type,
    issuer: from,
    audience: 'mewpa-pair-v1',
    requiredClaims: ['jti', 'iat', 'exp'],
    clockTolerance: 30,
    maxTokenAge: '2m',
  })
  const id = z.uuid().parse(payload.jti)
  if (expectedId !== undefined && id !== expectedId) throw Error('本次回复与请求不匹配')
  return { id, content: payload.content }
}
export function phoneTransport(endpoint: string, key: CryptoKey, network: Fetcher): Fetcher {
  return async (url, init) => {
    if (
      typeof url !== 'string' ||
      !url.startsWith(endpoint + '/') ||
      typeof init?.body !== 'string' ||
      init.method !== 'POST'
    )
      throw Error('配对操作无效')
    const operation = url.slice(endpoint.length + 1)
    const id = crypto.randomUUID()
    const frame = await seal(key, 'phone', id, {
      operation,
      authorization: new Headers(init.headers).get('Authorization') ?? '',
      payload: JSON.parse(init.body),
    })
    const result = await readJSON(
      async (input, options) => {
        const response = await network(input, options)
        // 只有通过认证的电脑回包才能撤销配对。隧道自身的错误不应清空手机上的授权。
        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          throw Error('隧道暂不可用')
        }
        return response
      },
      endpoint + '/phone',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame }),
        ...(operation === 'disconnect' ? { keepalive: true } : {}),
      },
      init.signal ?? undefined,
      55000,
    )
    const { content } = await openFrame(key, 'computer', result, id)
    const { status, body } = z
      .object({ status: z.number().int().min(200).max(599), body: z.unknown() })
      .parse(content)
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
