import test from 'node:test'
import assert from 'node:assert/strict'
import { microphone, photoDimensions, imageFile, pcmFromFile } from '../src/core/attachments'
import { toPCM } from '../src/core/multimodal'
import { decodePCM } from '../server/voice/recognize'
import { readChatFile } from '../src/core/chatFiles'

test('本地文件暂时不可读时可以恢复，取消或拒绝权限后不再读取', async () => {
  const file = new File(['秋水笔记'], '秋水.txt')
  const read = file.arrayBuffer.bind(file)
  let count = 0
  file.arrayBuffer = async () => {
    if (++count < 3) throw new DOMException('暂不可用', 'NotFoundError')
    return read()
  }
  assert.equal((await readChatFile(file)).text, '秋水笔记')
  assert.equal(count, 3)
  const abort = new AbortController()
  file.arrayBuffer = async () => {
    count++
    abort.abort()
    throw new DOMException('不可用', 'NotFoundError')
  }
  await assert.rejects(readChatFile(file, abort.signal), { name: 'AbortError' })
  file.arrayBuffer = async () => {
    count++
    throw new DOMException('拒绝访问', 'NotAllowedError')
  }
  await assert.rejects(readChatFile(file), { name: 'NotAllowedError' })
  assert.equal(count, 5)
})

test('相机和相册缩放保持方向与纵横比，拒绝空图片和不受支持的文件', async () => {
  assert.deepEqual(photoDimensions(4000, 3000, 1600), [1600, 1200])
  assert.deepEqual(photoDimensions(900, 1800, 1200), [600, 1200])
  assert.deepEqual(photoDimensions(310, 240, 1600), [310, 240])
  assert.throws(() => photoDimensions(0, 1000, 1400))
  await assert.rejects(imageFile(new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' })), /图片/)
})
test('语音只采集声音。授权中离开页面和录音结束都能关闭麦克风', async () => {
  let closed = 0,
    config: MediaStreamConstraints | undefined
  const devices = {
    getUserMedia: async (opts?: MediaStreamConstraints) => {
      config = opts
      return {
        getTracks: () => [
          {
            stop() {
              closed++
            },
          },
        ],
      } as unknown as MediaStream
    },
  }
  const c = new AbortController()
  await microphone(c.signal, devices)
  assert.equal(config?.video, false)
  assert.ok(config?.audio)
  c.abort()
  const later = new AbortController()
  const pending = microphone(later.signal, devices)
  later.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(closed, 2)
})
test('录音样本编码及还原使用单声道，音量截断，不发送空音频', () => {
  const input = new Float32Array(16000)
  input.set([-1.5, -0.5, 0, 0.5, 1.3])
  const back = decodePCM(toPCM(input))
  assert.equal(back[0], -1)
  assert.ok(back[4] > 0.999 && back[4] < 1)
  assert.ok(Math.abs(back[3] - 0.5) < 0.0001)
  assert.throws(() => toPCM(new Float32Array(0)))
})

test('不支持 Web Audio 的环境也能解码单声道和立体声 WAV，并拒绝截断的数据', async () => {
  const length = 32000
  const wav = new Uint8Array(44 + length * 4)
  const data = new DataView(wav.buffer)
  const mark = (at: number, text: string) => wav.set(new TextEncoder().encode(text), at)
  mark(0, 'RIFF')
  data.setUint32(4, wav.length - 8, true)
  mark(8, 'WAVEfmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, 2, true)
  data.setUint32(24, 32000, true)
  data.setUint32(28, 128000, true)
  data.setUint16(32, 4, true)
  data.setUint16(34, 16, true)
  mark(36, 'data')
  data.setUint32(40, length * 4, true)
  for (let at = 44; at < wav.length; at += 4) {
    data.setInt16(at, 16384, true)
    data.setInt16(at + 2, 8192, true)
  }
  const out = decodePCM(await pcmFromFile(new Blob([wav], { type: 'audio/wav' })))
  assert.equal(out.length, 16000)
  assert.ok(Math.abs(out[100] - 0.375) < 0.001)
  await assert.rejects(pcmFromFile(new Blob([wav.slice(0, -4)])), /音频|文件/)
  await assert.rejects(pcmFromFile(new Blob(['not audio'])), /音频|文件/)
})
