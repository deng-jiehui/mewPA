import { mkdir, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { voiceDirectory, voiceFiles, verifyFile } from './recognize'

const folder = voiceDirectory()
const source =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/'
await mkdir(folder, { recursive: true, mode: 0o700 })
for (const [name, digest] of Object.entries(voiceFiles)) {
  const target = join(folder, name)
  if (!existsSync(target)) {
    const response = await fetch(source + name, { signal: AbortSignal.timeout(600000) })
    if (!response.ok || !response.body) throw Error('语音模型下载失败，请稍后再试')
    const file = target + '.part'
    await writeFile(file, response.body as unknown as AsyncIterable<Uint8Array>, { mode: 0o600 })
    await verifyFile(file, digest)
    await rename(file, target)
  }
  await verifyFile(target, digest)
  console.log('已校验', name)
}
