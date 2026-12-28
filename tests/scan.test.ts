import { test } from 'node:test'
import assert from 'node:assert/strict'
import QRCode from 'qrcode'
import { makeLink } from '../src/core/relay'
import { scanPixels, openCamera } from '../src/core/scan'

const code = 'mew_i1_' + 'e'.repeat(43)
const link = makeLink('https://anonymous-demo.tunnelmole.net', code)
function render(value: string, inverted = false) {
  const matrix = QRCode.create(value, { errorCorrectionLevel: 'M' }).modules
  const size = (matrix.size + 8) * 5,
    data = new Uint8ClampedArray(size * size * 4)
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const x = Math.floor(col / 5) - 4,
        y = Math.floor(row / 5) - 4
      const dark = x >= 0 && x < matrix.size && y >= 0 && y < matrix.size && !!matrix.get(y, x)
      const color = dark === inverted ? 255 : 0
      data.set([color, color, color, 255], (row * size + col) * 4)
    }
  return { width: size, height: size, data }
}
test('本机解码真实配对二维码与反色码，返回校验后的授权而非任意链接', async () => {
  for (const inv of [false, true]) {
    const result = await scanPixels(render(link, inv))
    assert.deepEqual(result, { endpoint: 'https://anonymous-demo.tunnelmole.net/v1', invite: code })
  }
})
test('相机无图案时可继续取帧。普通网址、伪造域名和损坏的配对码不得自动打开', async () => {
  assert.equal(
    await scanPixels({ data: new Uint8ClampedArray(256 * 256 * 4), width: 256, height: 256 }),
    null,
  )
  for (const value of ['https://example.org', link.replace('.net.', '.net.evil.'), link.slice(0, -1)]) {
    await assert.rejects(scanPixels(render(value)), /有效的 mewPA 配对码/)
  }
})
test('只请求后摄视频，不请求麦克风，停止后归还所有轨道', async () => {
  let stops = 0,
    config: MediaStreamConstraints | undefined
  const track = {
    stop() {
      stops++
    },
  }
  const stream = { getTracks: () => [track, track] } as unknown as MediaStream
  const devices = {
    getUserMedia: async (opts?: MediaStreamConstraints) => {
      config = opts
      return stream
    },
  }
  const controller = new AbortController()
  const camera = await openCamera(controller.signal, devices)
  assert.equal(camera, stream)
  assert.equal(config?.audio, false)
  assert.deepEqual((config?.video as MediaTrackConstraints).facingMode, { ideal: 'environment' })
  controller.abort()
  assert.equal(stops, 2)
})
test('相机权限弹窗尚未结束就关闭扫描时，迟到的视频不能在后台采集', async () => {
  let stops = 0
  const stream = {
    getTracks: () => [
      {
        stop() {
          stops++
        },
      },
    ],
  } as unknown as MediaStream
  const controller = new AbortController()
  const pending = openCamera(controller.signal, { getUserMedia: async () => stream })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(stops, 1)
})
