import { EncryptJWT, jwtDecrypt } from 'jose'
import { z } from 'zod'
import { type Fetcher, NetworkError, readText } from './http'
import { channelKey, phoneTransport } from './phoneWire'
import { checkBase, connection, type RelaySession, relayCall, phoneApp } from './relay'

const routeType = 'mewpa-address-v1'
export async function addressRecord(invite: string, directory: string, endpoint: string) {
  checkBase(endpoint)
  return new EncryptJWT({ endpoint })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: routeType })
    .setIssuer(routeType)
    .setAudience(directory)
    .setIssuedAt()
    .encrypt(await channelKey(invite))
}
async function discover(
  root: string,
  key: CryptoKey,
  directory: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
) {
  const url = root + 'route-' + directory + '.txt?t=' + Date.now()
  const box = await readText(fetcher, url, { method: 'GET' }, signal, 6500)
  if (box.length > 2048) throw Error('地址记录无效')
  const { payload } = await jwtDecrypt(box.trim(), key, {
    issuer: routeType,
    audience: directory,
    typ: routeType,
    requiredClaims: ['iat'],
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
  })
  const endpoint = z.string().parse(payload.endpoint)
  checkBase(endpoint)
  return endpoint
}

export type SavedDevice = { id: string; key: CryptoKey; box: string }
const stamp = 'mewpa-remember-v1'
const data = connection.extend({
  token: z.string().regex(/^mew_s1_[\w-]{43}$/),
  endpoint: z.string(),
  since: z.number().int().nonnegative(),
})

// 配对信息另库存放，不进入用户资料、聊天记录、迁移文件或网页缓存。
function transact(
  operation: 'get' | 'put' | 'forget',
  record?: SavedDevice,
  expected?: string,
): Promise<SavedDevice | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mewpa-pairing', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('trusted')
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(Error('配对资料暂时被占用'))
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('trusted', operation === 'get' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('trusted')
      const read = store.get('current')
      let result: SavedDevice | undefined
      read.onsuccess = () => {
        result = read.result
        if (operation === 'get' || (expected !== undefined && result?.id !== expected)) return
        try {
          if (operation === 'put' && record) store.put(record, 'current')
          else if (operation === 'forget') store.delete('current')
          result = record
        } catch {
          tx.abort()
        }
      }
      tx.oncomplete = () => {
        db.close()
        resolve(result)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error ?? Error('设备不支持保存安全配对信息'))
      }
    }
  })
}
export const readDevice = () => transact('get')
export async function removeDevice(expected?: string) {
  await transact('forget', undefined, expected)
}
async function protect(
  session: RelaySession,
  key: CryptoKey,
  id: string,
  origin: string,
): Promise<SavedDevice> {
  checkBase(session.endpoint)
  if (key.extractable) throw Error('本机密钥不可导出')
  const credential = new EncryptJWT({ device: data.parse(session) })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: stamp })
    .setIssuer(stamp)
    .setAudience(origin)
    .setJti(id)
    .setIssuedAt()
  if (session.expiresAt !== null) credential.setExpirationTime(Math.ceil(session.expiresAt / 1000))
  const box = await credential.encrypt(key)
  return { id, box, key }
}

export async function rememberDevice(session: RelaySession, invite: string, origin: string) {
  const record = await protect(session, await channelKey(invite), crypto.randomUUID(), origin)
  await transact('put', record)
  return record
}
export function parseNewAddress(value: string) {
  const host = value
    .trim()
    .replace(/^https:\/\//, '')
    .replace(/\/(?:v1\/?)?$/, '')
  const endpoint = 'https://' + host + '/v1'
  checkBase(endpoint)
  return endpoint
}
export async function reconnectDevice(
  record: SavedDevice,
  origin: string,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
  replacement?: string,
  now = Date.now(),
) {
  const { key, id, box } = record
  if (!key || key.extractable || typeof box !== 'string' || box.length > 4096)
    throw Error('无效的本机配对')
  const { payload } = await jwtDecrypt(box, key, {
    issuer: stamp,
    audience: origin,
    typ: stamp,
    requiredClaims: ['iat', 'jti'],
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    currentDate: new Date(now),
  }).catch((e) => {
    if (e?.code === 'ERR_JWT_EXPIRED') throw new NetworkError(410, '临时服务已结束')
    throw Error('本机配对记录不可用')
  })
  if (payload.jti !== id) throw Error('配对记录已更换')
  const details = data.parse(payload.device)
  // 旧记录仍必须带有与服务一致的截止时间，不能把缺失或损坏的字段当作永久配对。
  if (payload.exp !== (details.expiresAt === null ? undefined : Math.ceil(details.expiresAt / 1000)))
    throw Error('配对期限不匹配')
  if (details.expiresAt !== null && details.expiresAt <= now)
    throw new NetworkError(410, '临时服务已结束')
  let endpoint = replacement ?? details.endpoint
  checkBase(endpoint)
  const relay: RelaySession = { ...details, endpoint, transport: phoneTransport(endpoint, key, fetcher) }
  // 用原令牌验证状态。不会重新申请配对，也不会重新提交对话、上传附件或调用模型。
  let status: unknown
  try {
    status = await relayCall({ relay, signal }, 'status', {})
  } catch (error) {
    signal?.throwIfAborted()
    if (
      replacement ||
      !details.directory ||
      (error instanceof NetworkError && [401, 410].includes(error.status))
    )
      throw error
    // Pages 部署可能延迟。公共地址服务的错误不能被当作配对电脑撤销授权。
    const tried = new Set([endpoint])
    for (const root of [phoneApp, 'https://raw.githubusercontent.com/deng-jiehui/mewPA/gh-pages/']) {
      signal?.throwIfAborted()
      const found = await discover(root, key, details.directory, fetcher, signal).catch(() => undefined)
      if (!found || tried.has(found)) continue
      tried.add(found)
      relay.endpoint = found
      relay.transport = phoneTransport(found, key, fetcher)
      try {
        status = await relayCall({ relay, signal }, 'status', {})
        endpoint = found
        break
      } catch (e) {
        if (e instanceof NetworkError && [401, 410].includes(e.status)) throw e
      }
    }
    signal?.throwIfAborted()
    if (!status) throw Error('无法更新电脑地址')
  }
  const live = z.object({ connection }).parse(status)
  if (details.directory && live.connection.directory !== details.directory) throw Error('配对电脑已变更')
  Object.assign(relay, live.connection)
  signal?.throwIfAborted()
  if (endpoint !== details.endpoint) {
    const next = await protect(relay, key, id, origin)
    const saved = await transact('put', next, id)
    if (saved?.box !== next.box) throw Error('本机配对已变化')
  }
  return relay
}
