import { maxPicture, audioSeconds, sampleRate, toPCM } from './multimodal'
import { localBytes } from './localFile'

export function photoDimensions(w: number, h: number, edge: number) {
  if (!(w > 0 && h > 0 && w * h <= 65000000)) throw Error('图片尺寸不合适，请先裁剪。')
  const scale = Math.min(1, edge / Math.max(w, h))
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))] as const
}
// 重新绘制图片，只传显示内容，不把相册路径和 EXIF 位置发给模型。
export function prepareImage(source: CanvasImageSource, w: number, h: number) {
  const canvas = document.createElement('canvas')
  for (const [side, quality] of [
    [1600, 0.84],
    [1400, 0.76],
    [1120, 0.71],
    [900, 0.65],
    [760, 0.6],
  ]) {
    const [width, height] = photoDimensions(w, h, side)
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('当前设备不支持图片处理')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(source, 0, 0, width, height)
    const data = canvas.toDataURL('image/jpeg', quality)
    if (data.startsWith('data:image/jpeg;base64,') && data.length <= maxPicture) return data
  }
  throw Error('图片过大，请先裁剪。')
}

export async function imageFile(file: File) {
  if (
    !/^image\/(?:jpeg|jpg|png|webp|heic|heif|avif|bmp|gif)$/i.test(file.type) ||
    !file.size ||
    file.size > 20 * 1024 * 1024
  )
    throw Error('请选择不超过 20 MB 的照片或截图，暂不支持此图片。')
  const image = new Image()
  let url = URL.createObjectURL(file)
  try {
    image.src = url
    try {
      await image.decode()
    } catch {
      // 文件句柄失效时从相同文件的字节重新解码，无需再次打开选择器。
      URL.revokeObjectURL(url)
      const bytes = await localBytes(file)
      url = URL.createObjectURL(new Blob([bytes], { type: file.type }))
      image.src = url
      try {
        await image.decode()
      } catch {
        throw Error('无法读取这张图片，请换用 JPEG 或 PNG。')
      }
    }
    return prepareImage(image, image.naturalWidth, image.naturalHeight)
  } finally {
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function microphone(
  signal: AbortSignal,
  devices: Pick<MediaDevices, 'getUserMedia'> = navigator.mediaDevices,
) {
  if (signal.aborted) throw new DOMException('已取消', 'AbortError')
  if (!devices?.getUserMedia) throw Error('此环境不能录音，可以改选音频文件或使用系统听写。')
  const stream = await devices.getUserMedia({
    audio: { channelCount: { ideal: 1 }, echoCancellation: true },
    video: false,
  })
  const release = () => stream.getTracks().forEach((t) => t.stop())
  if (signal.aborted) {
    release()
    throw new DOMException('已取消', 'AbortError')
  }
  signal.addEventListener('abort', release, { once: true })
  return stream
}

// 缺少 Web Audio 的浏览器可直接读取带附加块的 16 位 PCM WAV。
function waveSamples(buf: ArrayBuffer) {
  const invalid = () => new Error('请使用完整的 16 位 PCM WAV 音频文件。')
  const view = new DataView(buf)
  const tag = (p: number) => String.fromCharCode(...new Uint8Array(buf, p, 4))
  if (
    buf.byteLength < 44 ||
    tag(0) !== 'RIFF' ||
    tag(8) !== 'WAVE' ||
    view.getUint32(4, true) + 8 > buf.byteLength
  )
    throw invalid()
  let channels = 0,
    rate = 0
  for (let at = 12; at + 8 <= buf.byteLength;) {
    const type = tag(at),
      size = view.getUint32(at + 4, true)
    const start = at + 8
    if (start + size > buf.byteLength) throw invalid()
    if (type === 'fmt ') {
      if (size < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start + 14, true) !== 16)
        throw invalid()
      channels = view.getUint16(start + 2, true)
      rate = view.getUint32(start + 4, true)
      if (
        channels < 1 ||
        channels > 2 ||
        rate < 8000 ||
        rate > 192000 ||
        view.getUint16(start + 12, true) !== channels * 2
      )
        throw invalid()
    } else if (type === 'data') {
      if (!channels || !rate || !size || size % (channels * 2)) throw invalid()
      const frames = size / (channels * 2)
      if (frames > rate * audioSeconds || frames < rate / 5)
        throw Error('请选择 0.2 到 60 秒的语音片段。')
      const result = new Float32Array(Math.floor((frames * sampleRate) / rate))
      for (let i = 0; i < result.length; i++) {
        const a = Math.floor((i * rate) / sampleRate),
          b = Math.max(a + 1, Math.floor(((i + 1) * rate) / sampleRate))
        let sum = 0
        for (let j = a * channels; j < b * channels; j++) sum += view.getInt16(start + j * 2, true)
        result[i] = sum / ((b - a) * channels * 32768)
      }
      return result
    }
    at = start + size + (size % 2)
  }
  throw invalid()
}

export async function pcmFromFile(blob: Blob) {
  if (!blob.size || blob.size > 12 * 1024 * 1024) throw Error('请选择 12 MB 以内的语音片段。')
  const buf = await localBytes(blob)
  let samples: Float32Array
  if (typeof OfflineAudioContext === 'undefined') {
    samples = waveSamples(buf)
  } else {
    const ctx = new OfflineAudioContext(1, 1, sampleRate)
    let decoded: AudioBuffer
    try {
      decoded = await ctx.decodeAudioData(buf)
    } catch {
      throw Error('音频格式无法读取，请换用 WAV、MP3 或 M4A。')
    }
    if (decoded.duration > audioSeconds + 0.2 || decoded.duration < 0.2)
      throw Error('请选择 0.2 到 60 秒的语音片段。')
    const n = Math.min(decoded.length, audioSeconds * sampleRate)
    samples = new Float32Array(n)
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
      const data = decoded.getChannelData(channel)
      for (let i = 0; i < n; i++) samples[i] += data[i] / decoded.numberOfChannels
    }
  }
  if (!samples.some((n) => Math.abs(n) > 0.001)) throw Error('没有检测到声音，请检查麦克风。')
  return toPCM(samples)
}
