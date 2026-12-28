import { Aperture, Camera, Image as Picture, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { captureFrame, openCamera, scanPicture } from '../core/scan'
import type { Invitation } from '../core/relay'

function explain(e: unknown) {
  if (e instanceof Error) {
    if (['NotAllowedError', 'SecurityError'].includes(e.name))
      return '没有相机权限。可在浏览器或系统设置中允许相机，也能从相册选取二维码。'
    if (e.name === 'NotReadableError') return '相机可能正被占用，关闭其他相机应用后再试。'
    if (e.name === 'NotFoundError') return '没有找到摄像头，请从相册选择配对码。'
    if (e.name === 'Error' && /[\u3400-\u9fff]/u.test(e.message)) return e.message
  }
  return '无法识别，请重试或粘贴配对链接。'
}

export function ScanPair({
  onRead,
  autoScan,
}: {
  autoScan: boolean
  onRead: (invitation: Invitation) => void
}) {
  const player = useRef<HTMLVideoElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const task = useRef<AbortController | null>(null)
  const [mode, setMode] = useState<'idle' | 'camera' | 'image'>('idle')
  const [hint, setHint] = useState('')
  const [error, setError] = useState('')
  function stop() {
    task.current?.abort()
    task.current = null
    setMode('idle')
    setHint('')
  }
  useEffect(() => {
    if (autoScan) void camera()
    const leave = () => {
      if (task.current) {
        stop()
        setHint('扫描已停止，可点击重新打开。')
      }
    }
    const background = () => {
      if (document.hidden) leave()
    }
    document.addEventListener('visibilitychange', background)
    window.addEventListener('pagehide', leave)
    window.addEventListener('mew-pause', leave)
    return () => {
      task.current?.abort()
      document.removeEventListener('visibilitychange', background)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('mew-pause', leave)
    }
  }, [])
  function start(kind: 'camera' | 'image') {
    stop()
    setMode(kind)
    setError('')
    task.current = new AbortController()
    return task.current.signal
  }
  async function photo(file: File) {
    const signal = start('image')
    setHint('正在识别图片…')
    try {
      const invitation = await scanPicture(file, signal)
      if (!signal.aborted) {
        stop()
        onRead(invitation)
      }
    } catch (reason) {
      if (!signal.aborted) {
        stop()
        setError(explain(reason))
      }
    }
  }
  async function camera() {
    const video = player.current
    if (!video) return
    const signal = start('camera')
    setHint('请允许使用相机')
    let timer = 0
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        video.pause()
        video.srcObject = null
      },
      { once: true },
    )
    const fail = (e: unknown) => {
      if (!signal.aborted) {
        stop()
        setError(explain(e))
      }
    }
    const scan = async () => {
      if (signal.aborted) return
      try {
        const info = await captureFrame(video)
        if (signal.aborted) return
        if (info) {
          stop()
          onRead(info)
          return
        }
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof Error && e.message.includes('有效的 mewPA 配对码')) {
          setHint('这不是 mewPA 配对码，请换一张。')
        } else {
          fail(e)
          return
        }
      }
      timer = window.setTimeout(scan, 230)
    }
    try {
      const stream = await openCamera(signal)
      if (signal.aborted) return
      if (document.hidden) {
        stop()
        return
      }
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => fail(Error('相机已关闭，请重新扫码。')), { once: true })
      }
      video.srcObject = stream
      await video.play()
      if (signal.aborted) return
      setHint('将电脑上的配对码放进框内')
      void scan()
    } catch (e) {
      fail(e)
    }
  }
  return (
    <div className="scan-widget">
      <div className="scan-preview" hidden={mode !== 'camera'}>
        <video aria-label="配对相机预览" playsInline muted autoPlay ref={player} />
        <span className="scan-cross" aria-hidden="true">
          <Aperture size={18} />
        </span>
        <button aria-label="关闭相机" onClick={stop}>
          <X size={19} />
        </button>
      </div>
      {hint && (
        <p className="fine scan-hint" role="status">
          {hint}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <div className="scan-choices">
        <button
          type="button"
          className="scan-now"
          disabled={mode === 'image'}
          onClick={() => (mode === 'camera' ? stop() : void camera())}
        >
          <Camera size={19} />
          {mode === 'camera' ? '停止扫码' : '扫码配对'}
        </button>
        <button
          type="button"
          onClick={() => {
            stop()
            pick.current?.click()
          }}
          disabled={mode === 'image'}
        >
          <Picture size={18} />
          从相册选择
        </button>
      </div>
      <input
        hidden
        aria-label="选择配对码图片"
        type="file"
        accept="image/*"
        ref={pick}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void photo(file)
        }}
      />
      <p className="fine scan-foot">仅在本机识别二维码，不上传照片或视频。</p>
    </div>
  )
}
