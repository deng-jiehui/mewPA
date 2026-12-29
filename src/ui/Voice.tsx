import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FileAudio2, Mic, Square, AudioLines, Volume2, CircleStop } from 'lucide-react'
import { microphone, pcmFromFile } from '../core/attachments'
import { relayCall, relayMessage, type RelaySession } from '../core/relay'
import { NetworkError } from '../core/http'
import { nativeDevice } from '../ledger/android-bridge'
import { Sheet, errorMessage, type Toast } from './kit'

interface Dictator {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  abort: () => void
}
const webSpeech = () => {
  const env = window as typeof window & {
    SpeechRecognition?: new () => Dictator
    webkitSpeechRecognition?: new () => Dictator
  }
  return env.SpeechRecognition || env.webkitSpeechRecognition
}
export function Voice({
  relay,
  close,
  insert,
  initial,
}: {
  relay?: RelaySession
  close: () => void
  insert: (text: string) => void
  initial?: File
}) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'processing' | 'dictating'>(
    'idle',
  )
  const [bytes, setBytes] = useState<Blob | undefined>(initial)
  const [playback, setPlayback] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const awaitingMic = useRef(false)
  const dictation = useRef<Dictator | null>(null)
  const timer = useRef(0)
  const voiceAvailable = relay?.voice
  function stop() {
    clearInterval(timer.current)
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }
  function cancel() {
    abort.current?.abort()
    stop()
    dictation.current?.abort()
  }
  useEffect(() => {
    if (!bytes) {
      setPlayback('')
      return
    }
    const url = URL.createObjectURL(bytes)
    setPlayback(url)
    return () => URL.revokeObjectURL(url)
  }, [bytes])
  useEffect(() => {
    function pause() {
      if (recorder.current?.state === 'recording') stop()
      else if (awaitingMic.current && abort.current) {
        abort.current.abort()
        setPhase('idle')
      }
    }
    const inactive = () => {
      if (document.hidden) pause()
    }
    window.addEventListener('pagehide', pause)
    document.addEventListener('visibilitychange', inactive)
    window.addEventListener('mew-pause', pause)
    return () => {
      cancel()
      window.removeEventListener('pagehide', pause)
      document.removeEventListener('visibilitychange', inactive)
      window.removeEventListener('mew-pause', pause)
    }
  }, [])
  const begin = () => {
    cancel()
    awaitingMic.current = false
    recorder.current = null
    dictation.current = null
    setError('')
    const request = new AbortController()
    abort.current = request
    return request
  }
  async function record() {
    const request = begin()
    awaitingMic.current = true
    setPhase('starting')
    setElapsed(0)
    try {
      if (typeof MediaRecorder === 'undefined') throw Error('此设备无法直接录音，可以选择音频文件。')
      const stream = await microphone(request.signal)
      awaitingMic.current = false
      if (request.signal.aborted) return
      const recording = new MediaRecorder(stream)
      const parts: Blob[] = []
      recording.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data)
      }
      recording.onstop = () => {
        if (request.signal.aborted) return
        clearInterval(timer.current)
        request.abort()
        recorder.current = null
        if (parts.length) setBytes(new Blob(parts, { type: recording.mimeType || parts[0].type }))
        else setError('没有录到声音，请重新录制。')
        setPhase('idle')
      }
      recording.onerror = () => {
        if (request.signal.aborted) return
        request.abort()
        clearInterval(timer.current)
        setPhase('idle')
        setError('录音中断，请重试。')
      }
      recording.start()
      recorder.current = recording
      setBytes(undefined)
      setPhase('recording')
      const start = Date.now()
      timer.current = window.setInterval(() => {
        const duration = (Date.now() - start) / 1000
        setElapsed(Math.floor(duration))
        if (duration >= 59.6) stop()
      }, 200)
    } catch (e) {
      awaitingMic.current = false
      if (request.signal.aborted) return
      request.abort()
      setPhase('idle')
      setError(
        e instanceof Error && e.name === 'NotAllowedError'
          ? '请在浏览器或系统中允许麦克风，也可以选择音频文件。'
          : '无法打开麦克风，请检查设备和授权。',
      )
    }
  }
  async function transcribe() {
    if (!bytes || !voiceAvailable) return
    const request = begin()
    setPhase('processing')
    try {
      const pcm = await pcmFromFile(bytes)
      request.signal.throwIfAborted()
      const result = (await relayCall({ relay, signal: request.signal }, 'transcribe', { pcm })) as {
        text?: unknown
      }
      if (typeof result.text !== 'string' || !result.text.trim()) throw Error('没有识别到清晰的语音。')
      if (!request.signal.aborted) insert(result.text)
    } catch (e) {
      if (!request.signal.aborted) {
        setError(
          e instanceof NetworkError
            ? relayMessage(e)
            : e instanceof Error && /[\u3400-\u9fff]/.test(e.message)
              ? errorMessage(e)
              : '未能完成转写，请检查电脑连接。',
        )
        setPhase('idle')
      }
    }
  }
  async function dictate() {
    const request = begin()
    setPhase('dictating')
    try {
      if (nativeDevice.available) {
        const text = await nativeDevice.dictate()
        if (!request.signal.aborted && text.trim()) insert(text.trim())
        else if (!request.signal.aborted) setPhase('idle')
        return
      }
      const API = webSpeech()
      if (!API) throw Error('当前浏览器没有系统听写服务，可用键盘上的麦克风。')
      const listener = new API()
      dictation.current = listener
      listener.lang = 'zh-CN'
      listener.continuous = false
      listener.interimResults = false
      listener.onresult = (e) => {
        const answer = Array.from(e.results, (row) => row[0].transcript)
          .join('')
          .trim()
        if (answer && !request.signal.aborted) insert(answer)
      }
      listener.onerror = () => {
        if (!request.signal.aborted) setError('听写不可用，请检查权限或改用系统键盘。')
      }
      listener.onend = () => {
        if (!request.signal.aborted) setPhase('idle')
      }
      listener.start()
    } catch (e) {
      if (!request.signal.aborted) {
        setPhase('idle')
        setError(
          e instanceof Error && /[\u3400-\u9fff]/.test(e.message) ? e.message : '系统听写暂不可用。',
        )
      }
    }
  }
  const active = phase === 'recording'
  return (
    <Sheet
      title="语音输入"
      onClose={() => {
        cancel()
        close()
      }}
    >
      <div className="voice-pane">
        {voiceAvailable ? (
          <p className="fine">
            录音可以先试听，确认后由配对电脑本地转写。文字会填入输入框，核对后再发送。
          </p>
        ) : (
          <p className="fine">
            可以使用系统听写，或在首页配对已启用本机转写的电脑。手动输入时也可点键盘上的麦克风。
          </p>
        )}
        {voiceAvailable && (
          <>
            <input
              hidden
              type="file"
              accept="audio/*"
              aria-label="选择待转写音频"
              ref={pick}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                if (file.size > 12 * 1024 * 1024 || !file.size) {
                  setError('请选择小于 12 MB 的有效音频。')
                  return
                }
                setBytes(file)
                setError('')
              }}
            />
            <div className={'voice-controls' + (active ? ' live' : '')}>
              <button
                className="record-btn"
                aria-label={active ? '结束录音' : '开始录音'}
                disabled={phase !== 'idle' && !active}
                onClick={() => (active ? stop() : void record())}
              >
                {active ? <Square size={21} fill="currentColor" /> : <Mic size={25} />}
              </button>
              <strong role="status">
                {active
                  ? '录音中 · ' + elapsed + ' 秒'
                  : phase === 'processing'
                    ? '电脑正在转写…'
                    : phase === 'starting'
                      ? '正在打开麦克风…'
                      : bytes
                        ? '可试听或重新录制'
                        : '点按开始录音'}
              </strong>
              <small>单段最长 60 秒</small>
            </div>
            {playback && <audio controls preload="metadata" src={playback} aria-label="试听录音" />}
            <div className="task-controls">
              <button
                disabled={phase !== 'idle'}
                className="soft-btn"
                onClick={() => pick.current?.click()}
              >
                <FileAudio2 size={16} />
                选择音频
              </button>
              <button
                className="primary"
                disabled={!bytes || phase !== 'idle'}
                onClick={() => void transcribe()}
              >
                <AudioLines size={17} />
                在电脑上转写
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {(nativeDevice.available || webSpeech()) && (
          <>
            <button
              type="button"
              className="line-link"
              disabled={phase !== 'idle'}
              onClick={() => void dictate()}
            >
              <Mic size={17} />
              {phase === 'dictating' ? '正在听写…' : '系统听写'}
            </button>
            <p className="fine">系统听写可能由设备厂商或浏览器联网处理。</p>
          </>
        )}
      </div>
    </Sheet>
  )
}

export function ReadAloud({ text, toast }: { text: string; toast: Toast }) {
  const [playing, setPlaying] = useState(false)
  const speaking = useRef(false)
  useLayoutEffect(() => {
    // 一次只朗读一条消息，未播放的历史回答无需监听全局事件。
    if (!playing) return
    const ended = () => {
      speaking.current = false
      setPlaying(false)
    }
    const stop = () => {
      if (!speaking.current) return
      if (nativeDevice.available) void nativeDevice.read('').catch(() => {})
      else window.speechSynthesis?.cancel()
      ended()
    }
    window.addEventListener('mew-stop-reading', stop)
    window.addEventListener('mew-reading-finished', ended)
    window.addEventListener('mew-pause', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('mew-stop-reading', stop)
      window.removeEventListener('mew-reading-finished', ended)
      window.removeEventListener('mew-pause', stop)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [playing])
  if (typeof window === 'undefined' || (!nativeDevice.available && !('speechSynthesis' in window)))
    return null
  async function play() {
    window.dispatchEvent(new Event('mew-stop-reading'))
    if (playing) return
    const clean = text.replace(/\[\d+\]|\*\*/g, '').trim()
    if (!clean) return
    speaking.current = true
    setPlaying(true)
    try {
      if (nativeDevice.available) {
        await nativeDevice.read(clean)
        return
      }
      const utterance = new SpeechSynthesisUtterance(clean)
      utterance.lang = /[\u3400-\u9fff]/.test(clean) ? 'zh-CN' : 'en-US'
      const voices = window.speechSynthesis.getVoices()
      const local = voices.find(
        (v) => v.localService && v.lang.toLowerCase().startsWith(utterance.lang.slice(0, 2)),
      )
      if (local) utterance.voice = local
      utterance.onend = () => {
        speaking.current = false
        setPlaying(false)
      }
      utterance.onerror = () => {
        if (speaking.current) toast('朗读暂不可用，请检查系统语音设置。')
        speaking.current = false
        setPlaying(false)
      }
      window.speechSynthesis.speak(utterance)
    } catch (e) {
      speaking.current = false
      setPlaying(false)
      toast(e instanceof Error && /[\u3400-\u9fff]/.test(e.message) ? e.message : '朗读暂不可用。')
    }
  }
  return (
    <button
      aria-label={playing ? '停止朗读' : '朗读回答'}
      aria-pressed={playing}
      onClick={() => void play()}
    >
      {playing ? <CircleStop /> : <Volume2 />}
    </button>
  )
}
