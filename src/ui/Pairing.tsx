import { useEffect, useRef, useState } from 'react'
import { Laptop, ShieldCheck, RefreshCw, ScanLine, Unplug } from 'lucide-react'
import {
  pairPhone,
  parsePair,
  relayCall,
  relayMessage,
  type Invitation,
  type RelaySession,
} from '../core/relay'
import { Sheet } from './kit'
import { ScanPair } from './ScanPair'
import './Pairing.css'

export function PairSheet({
  initial,
  autoScan = false,
  close,
  connected,
}: {
  initial?: Invitation
  autoScan?: boolean
  close: () => void
  connected: (s: RelaySession, invite: string, remember: boolean) => Promise<void>
}) {
  const [remember, setRemember] = useState(true)
  const [link, setLink] = useState('')
  const [scanned, setScanned] = useState(initial)
  const invite = scanned ?? parsePair(link)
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
      if (!controller.signal.aborted) await connected(result, invite.invite, remember)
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
      {invite && (
        <div className="connection-badge">
          <Laptop size={24} />
        </div>
      )}
      {!invite && (
        <ScanPair
          autoScan={autoScan}
          onRead={(value) => {
            setScanned(value)
            setError('')
            setLink('')
          }}
        />
      )}
      {!scanned && (
        <label className="form-line">
          或粘贴电脑生成的配对链接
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
          {link ? '链接无效，请从电脑重新复制。' : '请使用电脑上的私人配对卡，请勿粘贴模型密钥。'}
        </p>
      )}
      {scanned && (
        <button
          disabled={waiting}
          className="text-btn"
          onClick={() => {
            setScanned(undefined)
            setError('')
          }}
        >
          换一张配对码
        </button>
      )}
      {invite && (
        <div className="pair-note">
          <ShieldCheck size={18} />
          <div>
            模型密钥留在电脑上。手机和电脑间的消息会加密。电脑会将问题发给模型或搜索服务，可能产生费用。
            月簿、长期记忆和配对前的聊天记录留在手机上。
          </div>
        </div>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {invite && (
        <>
          <label className="remember-line">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              disabled={waiting}
            />
            <span>
              在此设备记住配对<small>有效期内自动连接。公用设备请取消勾选。</small>
            </span>
          </label>
          <button className="primary" type="button" onClick={pair} disabled={!invite || waiting}>
            {waiting ? '正在连接…' : '确认配对'}
          </button>
          <p className="fine pair-foot">中转站密钥只留在电脑上。</p>
        </>
      )}
    </Sheet>
  )
}

export function ComputerPanel({
  state,
  relay,
  open,
  disconnect,
}: {
  state: import('./useConnection').PairedDevice
  relay?: RelaySession
  open: () => void
  disconnect: () => void
}) {
  const [address, setAddress] = useState('')
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!relay) return
    const clock = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(clock)
  }, [relay])
  if (state.phase === 'removing')
    return (
      <div className="panel pair-info" role="status">
        正在断开已配对电脑…
      </div>
    )
  if (!relay && state.remembered)
    return (
      <div className="panel pair-info">
        <b>{state.phase === 'joining' ? '正在恢复连接' : '已记住电脑 · 暂未连通'}</b>
        <p className="fine">
          电脑在线后会自动重试。若临时网址已变更，可在电脑上打开原配对卡，输入二维码下方的主机名。
        </p>
        <button
          className="soft-btn"
          disabled={state.phase === 'joining'}
          onClick={() => void state.check()}
        >
          重新连接
        </button>
        <details className="extra">
          <summary>更新电脑地址</summary>
          <label className="form-line">
            临时主机名
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
            />
          </label>
          <button
            type="button"
            className="soft-btn"
            onClick={() => void state.check(address)}
            disabled={!address.trim() || state.phase === 'joining'}
          >
            验证并更新
          </button>
        </details>
        <button className="line-link" onClick={open}>
          <ScanLine size={16} />
          重新扫码配对
        </button>
        <button className="line-link red" onClick={disconnect}>
          忘记这台电脑
        </button>
      </div>
    )
  if (!relay)
    return (
      <div className="panel">
        <button className="line-link" type="button" onClick={open}>
          <span className="pair-item">
            <ScanLine size={20} />
            配对电脑
          </span>
          <small>扫码配对 · 粘贴链接</small>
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
    setChecked(false)
    setError('')
    try {
      await relayCall({ relay }, 'status', {})
      setChecked(true)
    } catch (e) {
      setError(relayMessage(e))
      void state.check()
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
          {!expired && (
            <small>
              {['文字对话', relay.vision && '图片', relay.voice && '本机转写']
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
        </div>
        <button
          className="icon-btn"
          aria-label="检查连接"
          disabled={checking || expired}
          onClick={refresh}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      {checking && (
        <p className="fine" role="status">
          正在检查连接…
        </p>
      )}
      {!expired && checked && (
        <p className="fine" role="status">
          连接正常
        </p>
      )}
      <p className="fine">
        {until} 到期 · {new URL(relay.endpoint).hostname}
      </p>
      <p className="fine">
        {state.remembered
          ? '已在本机记住配对，重新打开应用时会自动连接。断开会移除本机凭证。'
          : '仅本次连接。重新扫码时可选记住设备。'}
        对话和检索不限次数，上游可能计费。
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <button className="line-link" onClick={open}>
        <span className="pair-item">
          <ScanLine size={19} />
          重新扫码配对
        </span>
      </button>
      <button className="soft-btn" onClick={disconnect}>
        <Unplug size={16} />
        断开配对
      </button>
    </div>
  )
}
