import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export type Grant = { invite: string; chats: number; searches: number }
export const issueInvite = () => 'mew_i1_' + randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest()
const equal = (a: Buffer, b: Buffer) => timingSafeEqual(a, b)
type Lease = { digest: Buffer; origin: string; controller: AbortController }

// 额度跟随授权，不跟随浏览器。重新扫码仅撤销旧会话，不会增加额度。
export class Allowance {
  private readonly invitation: Buffer
  private access?: Lease
  private active = false
  private spent: number[] = []
  private left: { chats: number; searches: number }

  constructor(grant: Grant) {
    if (
      !/^mew_i1_[A-Za-z0-9_-]{43}$/.test(grant.invite) ||
      ![grant.chats, grant.searches].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1000)
    )
      throw Error('请提供有效的配对凭证与额度')
    this.invitation = hash(grant.invite)
    this.left = { chats: grant.chats, searches: grant.searches }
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
  balance() {
    return { ...this.left }
  }
  start(kind: 'chats' | 'searches', now: number) {
    this.spent = this.spent.filter((at) => at > now - 60_000)
    if (!this.access || this.active || this.spent.length >= 8 || this.left[kind] === 0) return null
    // 在第一次异步操作前扣减，失败、断线和引用重试也需要计入。
    this.left[kind]--
    this.spent.push(now)
    this.active = true
    return this.access.controller.signal
  }
  done() {
    this.active = false
  }
}
