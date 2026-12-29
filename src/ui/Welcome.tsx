import { useEffect, useState } from 'react'
import { ArrowUpRight, BookmarkPlus, Feather, Globe2, History, ScanLine, Wallet } from 'lucide-react'

interface Props {
  remembered: boolean
  connectionPhase?: import('./useConnection').ConnectionState['phase']
  nickname: string
  remember: boolean
  model: string
  paired: boolean
  expiresAt?: number
  privateMode: boolean
  start: (kind: string) => void
}
const strands = Array.from({ length: 27 }, (_, i) => {
  const t = i / 26
  const peak = (centre: number, width: number) => Math.exp(-Math.pow((t - centre) / width, 2))
  const size = 14 + 40 * peak(0.24, 0.12) + 84 * peak(0.49, 0.14) + 43 * peak(0.76, 0.118)
  return { height: size * (0.89 + 0.11 * Math.cos(t * 52)) + '%', animationDelay: -i * 0.125 + 's' }
})
export function Welcome({
  nickname,
  remember,
  model,
  paired,
  expiresAt,
  privateMode,
  start,
  connectionPhase,
  remembered,
}: Props) {
  const [time, setTime] = useState(() => Date.now())
  useEffect(() => {
    const update = () => setTime(Date.now())
    const timer = window.setInterval(update, 30000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const now = new Date(time)
  const hour = now.getHours()
  const greeting =
    hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const loading = connectionPhase === 'loading'
  const reconnecting = loading || connectionPhase === 'joining' || connectionPhase === 'offline'
  const expired =
    connectionPhase === 'expired' ||
    connectionPhase === 'revoked' ||
    (paired && !!expiresAt && time >= expiresAt)
  const active = !expired && !!model && !reconnecting
  const title = loading
    ? '正在检查连接'
    : connectionPhase === 'joining'
      ? '正在重新连接'
      : connectionPhase === 'offline'
        ? '电脑暂时离线'
        : connectionPhase === 'revoked'
          ? '原配对已失效'
          : expired
            ? '配对已到期'
            : paired
              ? '电脑已配对'
              : active
                ? '已选择模型'
                : '本机模式'
  const commands = [
    ['search', '联网搜索', '联网查资料', Globe2],
    ['entry', '记一笔', '记一笔', BookmarkPlus],
    ['spend', '本月花销', '看看本月花销', Wallet],
    remember && !privateMode
      ? (['remember', '记住偏好', '记住我的偏好', Feather] as const)
      : (['history', '历史对话', '查看历史对话', History] as const),
  ] as const
  return (
    <div className="welcome">
      <div className="hero">
        <time>
          {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
          <i />
          {now.toLocaleDateString('zh-CN', { weekday: 'long' })}
        </time>
        <h2>
          {greeting}
          {nickname ? '，' + nickname : ''}
        </h2>
      </div>
      <section className={'assistant-status' + (active ? ' ready' : '')} aria-label="助手状态">
        <div className="status-top">
          <div>
            <span className="status-label">
              <i />
              {title}
            </span>
            <h3>
              {active
                ? model
                : loading
                  ? '正在打开助手'
                  : reconnecting
                    ? remembered
                      ? '已记住这台电脑'
                      : '仅本次配对'
                    : expired
                      ? '重新连接电脑'
                      : '开启 AI 对话'}
            </h3>
          </div>
          <div className="signal-art" aria-hidden="true">
            {strands.map((style, i) => (
              <i key={i} style={style} />
            ))}
          </div>
        </div>
        <p>
          {loading
            ? '正在读取本机的连接设置。'
            : reconnecting
              ? remembered
                ? '会自动重试，月簿和记忆仍可使用。可在管理连接中更新地址。'
                : '月簿和记忆仍可使用，恢复网络后可重试。'
              : active
                ? privateMode
                  ? '临时对话不保存记录，也不读取个人记忆。'
                  : '直接提问，或选择「联网」查找带来源的回答。'
                : '现在可以搜索和记账，配对电脑后还能自由对话。'}
        </p>
        <div className="status-buttons">
          {reconnecting && (
            <button
              className="link-device"
              disabled={loading || connectionPhase === 'joining'}
              onClick={() => start('resume')}
            >
              重新连接
            </button>
          )}
          {!active && !reconnecting && (
            <button className="link-device" onClick={() => start('pair')}>
              <ScanLine size={18} />
              扫码配对
            </button>
          )}
          {active && (
            <button className="link-device" onClick={() => start('ask')}>
              开始提问
              <ArrowUpRight size={17} />
            </button>
          )}
          <button className="model-status" onClick={() => start('settings')}>
            {active || reconnecting ? '管理连接' : '连接设置'}
            <ArrowUpRight size={15} />
          </button>
        </div>
      </section>
      <div className="quick">
        {commands.map(([id, label, description, Icon]) => (
          <button key={id} aria-label={description} onClick={() => start(id)}>
            <Icon size={22} strokeWidth={1.65} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
