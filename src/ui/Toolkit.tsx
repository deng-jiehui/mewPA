import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  Images,
  FileAudio2,
  ReceiptText,
  CalendarPlus,
  Mail,
  MapPin,
  MessageSquare,
  SwitchCamera,
  ScanLine,
  Wallet,
} from 'lucide-react'
import { Sheet, type Toast } from './kit'
import { newAction, type DeviceAction } from '../actions/device'
import { imageFile, prepareImage } from '../core/attachments'
import { imageCount } from '../core/multimodal'
import { openCamera } from '../core/scan'

interface Props {
  close: () => void
  camera: () => void
  audio: (f: File) => void
  edit: (d: DeviceAction) => void
  add: (pictures: string[], receipt: boolean) => void
  enter: () => void
  pair: () => void
  remaining: number
  receipt: boolean
  local: boolean
  canSee: boolean
  voice: boolean
  toast: Toast
}
export function Toolkit({
  close,
  camera,
  audio,
  edit,
  add,
  enter,
  pair,
  remaining,
  receipt,
  local,
  canSee,
  voice,
  toast,
}: Props) {
  const photos = useRef<HTMLInputElement>(null)
  const sound = useRef<HTMLInputElement>(null)
  const bill = useRef(false)
  const stopped = useRef(false)
  const [working, setWorking] = useState(false)
  useEffect(() => {
    stopped.current = false
    return () => {
      stopped.current = true
    }
  }, [])
  const locked = remaining === 0 || receipt
  const choose = (asBill: boolean) => {
    if (locked || (asBill && remaining !== imageCount)) return
    bill.current = asBill
    const target = photos.current
    if (target) {
      target.multiple = !asBill
      target.click()
    }
  }
  async function take(files: File[]) {
    if (!files.length) return
    if (files.length > remaining || (bill.current && files.length > 1)) {
      toast(bill.current ? '小票只选一张图片' : '一次最多选择三张图片')
      return
    }
    setWorking(true)
    try {
      const result = []
      for (const file of files) {
        if (stopped.current) return
        result.push(await imageFile(file))
      }
      if (!stopped.current) add(result, bill.current)
    } catch (e) {
      if (!stopped.current) toast(e instanceof Error ? e.message : '图片读取失败')
    } finally {
      if (!stopped.current) setWorking(false)
    }
  }
  return (
    <Sheet title="添加与操作" onClose={close}>
      <div className="tool-grid">
        <button disabled={working || locked} onClick={() => choose(false)}>
          <Images />
          图片
        </button>
        <button disabled={working || locked} onClick={camera}>
          <Camera />
          拍照
        </button>
        <button disabled={working || remaining !== imageCount} onClick={() => choose(true)}>
          <ReceiptText />
          小票记账
        </button>
        <button disabled={working || !voice || local} onClick={() => sound.current?.click()}>
          <FileAudio2 />
          音频
        </button>
      </div>
      <p className="fine tool-description">
        {working
          ? '正在本机处理图片…'
          : local
            ? '仅本机模式不发送附件。'
            : !canSee
              ? '识图需要支持图片的模型。配对电脑后还能转写音频。'
              : voice
                ? '点发送才会把图片交给模型。语音由配对电脑转写。请先遮住账号和配对码。'
                : '图片在点发送后交给模型。音频文件需要支持转写的电脑。'}
      </p>
      <h3>手机操作</h3>
      <div className="tool-grid device-tools">
        <button disabled={working} onClick={() => edit(newAction('calendar'))}>
          <CalendarPlus />
          日程
        </button>
        <button disabled={working} onClick={() => edit(newAction('map'))}>
          <MapPin />
          导航
        </button>
        <button disabled={working} onClick={() => edit(newAction('sms'))}>
          <MessageSquare />
          短信
        </button>
        <button disabled={working} onClick={() => edit(newAction('mail'))}>
          <Mail />
          邮件
        </button>
      </div>
      <p className="fine tool-description">
        也可以直接说「明天下午三点提醒我开会」。草稿需要你核对，系统应用负责最后确认。
      </p>
      <div className="tool-more">
        <button disabled={working} className="soft-btn" onClick={enter}>
          <Wallet size={17} />
          记一笔
        </button>
        <button disabled={working} className="soft-btn" onClick={pair}>
          <ScanLine size={17} />
          配对电脑
        </button>
      </div>
      <input
        type="file"
        ref={photos}
        hidden
        accept="image/*"
        aria-label="选择聊天图片"
        onChange={(e) => {
          const files = Array.from(e.target.files || [])
          e.target.value = ''
          void take(files)
        }}
      />
      <input
        type="file"
        ref={sound}
        hidden
        accept="audio/*"
        aria-label="选择音频文件"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f || !f.size || f.size > 12 * 1024 * 1024) {
            toast('请选择 12 MB 以内的音频文件。')
            return
          }
          audio(f)
        }}
      />
    </Sheet>
  )
}

export function Photo({
  close,
  add,
  choose,
}: {
  close: () => void
  add: (photo: string) => void
  choose: () => void
}) {
  const player = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [selfie, setSelfie] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    const request = new AbortController()
    controller.current = request
    const video = player.current!
    const stop = () => {
      request.abort()
      video.pause()
      video.srcObject = null
    }
    const hidden = () => {
      if (document.hidden) {
        stop()
        close()
      }
    }
    const pause = () => {
      stop()
      close()
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('mew-pause', pause)
    window.addEventListener('pagehide', pause)
    setReady(false)
    setError('')
    openCamera(request.signal, navigator.mediaDevices, selfie ? 'user' : 'environment')
      .then(async (stream) => {
        if (request.signal.aborted) return
        video.srcObject = stream
        await video.play()
        if (!request.signal.aborted) setReady(true)
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setError('相机未获授权或不可用，请检查权限或改选图片。')
          stop()
        }
      })
    return () => {
      stop()
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('mew-pause', pause)
      window.removeEventListener('pagehide', pause)
    }
  }, [selfie])
  function shot() {
    const el = player.current
    if (!ready || !el) return
    try {
      const data = prepareImage(el, el.videoWidth, el.videoHeight)
      controller.current?.abort()
      add(data)
    } catch {
      setError('未能取得照片，请重试。')
    }
  }
  return (
    <Sheet title="拍照" onClose={close}>
      {!error && <p className="fine">拍摄后先预览，点击发送才会交给模型。</p>}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <video
        className="photo-live"
        hidden={!!error}
        ref={player}
        autoPlay
        playsInline
        muted
        aria-label="拍照预览"
      />
      <div className="photo-controls">
        <button type="button" onClick={choose}>
          <Images size={21} />
          相册
        </button>
        <button type="button" aria-label="拍摄照片" className="shutter" disabled={!ready} onClick={shot}>
          <Camera size={24} />
        </button>
        <button type="button" onClick={() => setSelfie(!selfie)}>
          <SwitchCamera size={22} />
          切换
        </button>
      </div>
    </Sheet>
  )
}
