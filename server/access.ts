import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export type Grant = { invite: string }
export const issueInvite = () => 'mew_i1_' + randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest()
const equal = (a: Buffer, b: Buffer) => timingSafeEqual(a, b)
type Lease = { digest: Buffer; origin: string; controller: AbortController }

// 每个配对码只保留一个有效的手机会话，换机时一并取消旧请求。
export class DeviceAccess {
  private readonly invitation: Buffer
  private access?: Lease

  constructor(grant: Grant) {
    if (!/^mew_i1_[A-Za-z0-9_-]{43}$/.test(grant.invite)) throw Error('配对凭证无效')
    this.invitation = hash(grant.invite)
  }
  accepts(invite: string) {
    return equal(this.invitation, hash(invite))
  }
  permits(token: string, origin: string) {
    const l = this.access
    return l?.origin === origin && equal(l.digest, hash(token))
  }
  revoke() {
    this.access?.controller.abort()
    this.access = undefined
  }
  replace(origin: string) {
    this.revoke()
    const token = 'mew_s1_' + randomBytes(32).toString('base64url')
    this.access = { origin, digest: hash(token), controller: new AbortController() }
    return token
  }
  get signal() {
    return this.access?.controller.signal
  }
}
