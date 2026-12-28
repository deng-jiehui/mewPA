import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const voiceFiles = {
  'model.int8.onnx': 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
  'tokens.txt': 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
  LICENSE: '221c6df10b0931a5629adad671ea48fb7747e034c414b6d2bfa275bc3dd4ea17',
}
export function voiceDirectory() {
  return (
    process.env.MEWPA_ASR_DIR ||
    join(process.env.LOCALAPPDATA || homedir(), 'mewPA', 'Models', 'SenseVoice-20240717')
  )
}
export async function verifyFile(path: string, digest: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== digest) throw Error('语音模型文件校验未通过')
}

export function decodePCM(data: string) {
  if (!data || data.length > 2560000 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))
    throw Error('音频编码无效')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length % 2 || bytes.length < 6400 || bytes.length > 1920000)
    throw Error('请录制 0.2 到 60 秒语音')
  const samples = new Float32Array(bytes.length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(i * 2) / 32768
  return samples
}

type Stream = { acceptWaveform: (input: { sampleRate: number; samples: Float32Array }) => void }
type Recognizer = { createStream: () => Stream; decodeAsync: (s: Stream) => Promise<{ text: string }> }
const require = createRequire(import.meta.url)
async function load(folder: string): Promise<Recognizer> {
  for (const [name, digest] of Object.entries(voiceFiles)) await verifyFile(join(folder, name), digest)
  const { OfflineRecognizer } = require('sherpa-onnx-node')
  return OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: join(folder, 'model.int8.onnx'),
        language: 'auto',
        useInverseTextNormalization: 1,
      },
      tokens: join(folder, 'tokens.txt'),
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
  })
}

export function offlineVoice(folder = voiceDirectory()) {
  try {
    require.resolve('sherpa-onnx-node')
  } catch {
    return
  }
  if (!Object.keys(voiceFiles).every((n) => existsSync(join(folder, n)))) return
  let ready: Promise<Recognizer> | undefined,
    tail = Promise.resolve()
  // 本机串行转写，按需加载，不记录样本和文本。
  return (samples: Float32Array, signal: AbortSignal) => {
    const job = tail.then(async () => {
      signal.throwIfAborted()
      const model = await (ready ??= load(folder))
      signal.throwIfAborted()
      const stream = model.createStream()
      stream.acceptWaveform({ samples, sampleRate: 16000 })
      const { text } = await model.decodeAsync(stream)
      signal.throwIfAborted()
      return text.replace(/<\|[^>]{0,48}\|>/g, '').trim()
    })
    tail = job.then(
      () => {},
      () => {},
    )
    return job
  }
}
