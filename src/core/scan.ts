import { parsePair, type Invitation } from './relay'

type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>
const cancelled = () => new DOMException('已关闭扫码', 'AbortError')
export async function scanPixels(frame: Pixels): Promise<Invitation | null> {
  const { default: decode } = await import('jsqr')
  const result = decode(frame.data, frame.width, frame.height, { inversionAttempts: 'attemptBoth' })
  if (!result) return null
  const invitation = parsePair(result.data)
  if (!invitation) throw Error('这不是有效的 mewPA 配对码，请扫描电脑上的私人配对卡。')
  return invitation
}

export async function openCamera(
  signal: AbortSignal,
  devices: Pick<MediaDevices, 'getUserMedia'> = navigator.mediaDevices,
  facing: 'user' | 'environment' = 'environment',
) {
  if (signal.aborted) throw cancelled()
  if (!devices?.getUserMedia) throw Error('当前环境无法使用相机，可选取二维码图片或粘贴配对链接。')
  const stream = await devices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } },
  })
  const close = () => stream.getTracks().forEach((t) => t.stop())
  if (signal.aborted) {
    close()
    throw cancelled()
  }
  signal.addEventListener('abort', close, { once: true })
  return stream
}

function raster(
  frame: HTMLVideoElement | HTMLImageElement,
  width: number,
  height: number,
  square: boolean,
) {
  const w = square ? Math.min(width, height) : width
  const h = square ? w : height
  const scale = Math.min(1, (square ? 750 : 1750) / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('设备不支持本机图像识别，可以粘贴链接配对。')
  ctx.drawImage(frame, (width - w) / 2, (height - h) / 2, w, h, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

export function captureFrame(video: HTMLVideoElement) {
  if (video.readyState < 2 || !video.videoHeight || !video.videoWidth) return null
  return scanPixels(raster(video, video.videoWidth, video.videoHeight, true))
}

export async function scanPicture(file: File, signal: AbortSignal) {
  if (signal.aborted) throw cancelled()
  if (
    file.size > 20 * 1024 * 1024 ||
    !/^image\/(png|jpe?g|webp|heic|heif|avif|bmp|gif)$/i.test(file.type)
  ) {
    throw Error('请选择 20 MB 以内的二维码照片或截图。')
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  const cancel = () => img.removeAttribute('src')
  signal.addEventListener('abort', cancel, { once: true })
  try {
    img.src = url
    try {
      await img.decode()
    } catch {
      throw Error('照片无法读取，请换一张清晰的二维码截图。')
    }
    if (signal.aborted) throw cancelled()
    const w = img.naturalWidth,
      h = img.naturalHeight
    if (!w || !h || w * h > 64000000) throw Error('请先裁剪到二维码区域。')
    let info = await scanPixels(raster(img, w, h, false))
    if (!info && !signal.aborted && Math.max(w, h) > 1000)
      info = await scanPixels(raster(img, w, h, true))
    if (!info) throw Error('没有识别到二维码，请保留二维码周围的白边再试。')
    return info
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    URL.revokeObjectURL(url)
  }
}
