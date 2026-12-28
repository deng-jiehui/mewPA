import { useEffect, useRef, useState } from 'react'
import { Laptop, ShieldCheck, RefreshCw, ScanLine, Unplug } from 'lucide-react'
import {
  pairPhone,
  parsePair,
  relayCall,
  relayMessage,
  type Invitation,
  type Meter,
  type RelaySession,
} from '../core/relay'
import { Sheet } from './kit'
import './Pairing.css'

export function PairSheet({
  initial,
  close,
  connected,
}: {
  initial?: Invitation
  close: () => void
  connected: (s: RelaySession) => void
}) {
  const [link, setLink] = useState('')
  const invite = initial ?? parsePair(link)
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [])
  async function pair() {
    if (!invite || waiting) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setWaiting(true)
    setError('')
    try {
      const result = await pairPhone(invite, fetch, controller.signal)
      if (!controller.signal.aborted) connected(result)
    } catch (reason) {
      if (!controller.signal.aborted) setError(relayMessage(reason))
    } finally {
      if (!controller.signal.aborted) setWaiting(false)
    }
  }
  return (
    <Sheet
      title="连接我的电脑"
      onClose={() => {
        request.current?.abort()
        close()
      }}
    >
      <div className="connection-badge">
        <Laptop size={24} />
      </div>
      {!initial && (
        <label className="form-line">
          电脑生成的配对链接
          <input
            type="password"
            placeholder="在这里粘贴完整链接"
            value={link}
            autoComplete="off"
            disabled={waiting}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => {
              setLink(e.target.value)
              setError('')
            }}
          />
        </label>
      )}
      {invite ? (
        <>
          <p className="pair-host">{new URL(invite.endpoint).hostname}</p>
          <p className="fine">
            请核对电脑上显示的地址，只确认自己生成的配对。配对后将开启新对话，并断开旧页面。
          </p>
        </>
      ) : (
        <p className="fine">
          {link
            ? '链接无效，请从电脑重新复制。'
            : '可以直接用手机浏览器扫描电脑上的专属二维码。请勿粘贴模型密钥。'}
        </p>
      )}
      <div className="pair-note">
        <ShieldCheck size={18} />
        <div>
          模型密钥留在电脑上。手机和电脑间的消息会加密。电脑会将问题发给模型或搜索服务，可能产生费用。
          月簿、长期记忆和配对前的聊天记录留在手机上。
        </div>
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <button className="primary" type="button" onClick={pair} disabled={!invite || waiting}>
        {waiting ? '正在连接…' : '确认配对'}
      </button>
      <p className="fine pair-foot">只在当前页面生效，刷新后可重新扫码。</p>
    </Sheet>
  )
}

export function ComputerPanel({
  relay,
  open,
  disconnect,
  update,
}: {
  relay?: RelaySession
  open: () => void
  disconnect: () => void
  update: (m: Meter) => void
}) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!relay) return
    const clock = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(clock)
  }, [relay])
  if (!relay)
    return (
      <div className="panel">
        <button className="line-link" type="button" onClick={open}>
          <span className="pair-item">
            <ScanLine size={20} />
            配对电脑
          </span>
          <small>使用临时链接</small>
        </button>
      </div>
    )
  const expired = now >= relay.expiresAt
  const until = new Date(relay.expiresAt).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  async function refresh() {
    if (!relay || checking) return
    setChecking(true)
    setError('')
    try {
      await relayCall({ relay, onMeter: update }, 'status', {})
    } catch (e) {
      setError(relayMessage(e))
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="panel pair-info">
      <div className="pair-title">
        <span className="connection-badge">
          <Laptop size={21} />
        </span>
        <div>
          <b>{expired ? '试用已到期' : '已配对电脑'}</b>
          <small>{relay.model}</small>
        </div>
        <button
          className="icon-btn"
          aria-label="刷新额度"
          disabled={checking || expired}
          onClick={refresh}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      <div className="pair-meters">
        <div>
          <small>剩余模型请求</small>
          <b>{relay.chats} 次</b>
        </div>
        <div>
          <small>剩余搜索</small>
          <b>{relay.searches} 次</b>
        </div>
      </div>
      <p className="fine">
        {until} 到期 · {new URL(relay.endpoint).hostname}
      </p>
      <p className="fine">
        模型回复和引用复核分别计次，失败也计入。联网回答会用到搜索和模型。配对期间暂停直连设置，刷新页面后需重新扫码。
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <button className="soft-btn" onClick={disconnect}>
        <Unplug size={16} />
        断开配对
      </button>
    </div>
  )
}
