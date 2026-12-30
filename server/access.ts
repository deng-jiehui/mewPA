import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

const saved = z.strictObject({
  invite: z.string().regex(/^mew_i1_[\w-]{43}$/),
  addressId: z.string().regex(/^[a-f0-9]{32}$/),
  lease: z.strictObject({ origin: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
})
type Identity = z.infer<typeof saved>
export type Grant = Pick<Identity, 'invite' | 'lease'> & {
  addressId?: string
  saveLease?: (lease?: Identity['lease']) => void
}
export const issueInvite = () => 'mew_i1_' + randomBytes(32).toString('base64url')
// 持久身份与每次启动的隧道目录分离。只保存令牌摘要，启动失败不覆盖损坏的身份。
export function persistentGrant(folder: string) {
  const file = join(folder, 'device.json')
  if (!existsSync(file))
    writeFileSync(
      file,
      JSON.stringify({ invite: issueInvite(), addressId: randomBytes(16).toString('hex') }),
      { mode: 0o600, flag: 'wx' },
    )
  const identity = saved.parse(JSON.parse(readFileSync(file, 'utf8')))
  return {
    ...identity,
    saveLease(lease?: Identity['lease']) {
      writeFileSync(file + '.next', JSON.stringify({ ...identity, lease }), { mode: 0o600 })
      renameSync(file + '.next', file)
    },
  }
}
const hash = (value: string) => createHash('sha256').update(value).digest()
const equal = (a: Buffer, b: Buffer) => timingSafeEqual(a, b)
type Lease = { digest: Buffer; origin: string; controller: AbortController }

// 每个配对码只保留一个有效的手机会话，换机时一并取消旧请求。
export class DeviceAccess {
  private readonly invitation: Buffer
  private access?: Lease

  constructor(private readonly grant: Grant) {
    if (!/^mew_i1_[A-Za-z0-9_-]{43}$/.test(grant.invite)) throw Error('配对凭证无效')
    this.invitation = hash(grant.invite)
    if (grant.lease)
      this.access = {
        origin: grant.lease.origin,
        digest: Buffer.from(grant.lease.digest, 'hex'),
        controller: new AbortController(),
      }
  }
  accepts(invite: string) {
    return equal(this.invitation, hash(invite))
  }
  permits(token: string, origin: string) {
    const l = this.access
    return l?.origin === origin && equal(l.digest, hash(token))
  }
  revoke() {
    this.grant.saveLease?.()
    this.close()
  }
  close() {
    this.access?.controller.abort()
    this.access = undefined
  }
  replace(origin: string) {
    const token = 'mew_s1_' + randomBytes(32).toString('base64url')
    this.grant.saveLease?.({ origin, digest: hash(token).toString('hex') })
    this.close()
    this.access = { origin, digest: hash(token), controller: new AbortController() }
    return token
  }
  get signal() {
    return this.access?.controller.signal
  }
}
