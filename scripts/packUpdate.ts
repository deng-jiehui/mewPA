import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { descriptor, signedUpdate } from './webRelease'

const keyPath = resolve(
  process.env.MEWPA_WEB_SIGNING_KEY ||
    join(process.env.LOCALAPPDATA || homedir(), 'mewPA', 'Signing', 'web-update.pem'),
)
const pinPath = 'android/app/src/main/res/raw/mewpa_update_key.txt'
if ((keyPath + sep).toLowerCase().startsWith((process.cwd() + sep).toLowerCase()))
  throw Error('请将更新私钥放在项目目录外')

if (process.argv.includes('--init')) {
  if (existsSync(pinPath) || existsSync(keyPath)) throw Error('已有更新密钥，拒绝覆盖')
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 })
  mkdirSync(dirname(pinPath), { recursive: true })
  const keys = generateKeyPairSync('rsa', { modulusLength: 3072 })
  writeFileSync(keyPath, keys.privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    flag: 'wx',
    mode: 0o600,
  })
  writeFileSync(
    pinPath,
    keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') + '\n',
    { flag: 'wx' },
  )
  console.log('新建了独立的网页更新签名。请单独备份私钥，仓库仅包含公钥。')
} else {
  if (!existsSync(keyPath)) throw Error('找不到网页签名私钥，请设置 MEWPA_WEB_SIGNING_KEY')
  const manifest = readFileSync('dist/release.txt', 'utf8')
  const [, version, minimum, build] = manifest.split('\n')
  const assets = new Map<string, Buffer>()
  for (const file of readdirSync('dist', { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue
    if (!file.isFile()) throw Error('发布目录存在非普通文件')
    const path = join(file.parentPath, file.name)
    const name = relative('dist', path).replaceAll('\\', '/')
    if (name !== 'sw.js' && name !== 'release.txt') assets.set(name, readFileSync(path))
  }
  if (manifest !== descriptor(version, Number(minimum), build, assets))
    throw Error('生成清单后资源有变动')
  const content = signedUpdate(
    manifest,
    createPrivateKey(readFileSync(keyPath)),
    readFileSync(pinPath, 'utf8'),
  )
  const target = join('release', 'web-' + version + '-' + build)
  mkdirSync(target, { recursive: true })
  const expected = new Set([...assets.keys(), 'sw.js', 'release.txt', 'web-update.txt', '.nojekyll'])
  for (const f of readdirSync(target, { recursive: true, withFileTypes: true })) {
    const name = relative(target, join(f.parentPath, f.name)).replaceAll('\\', '/')
    if (f.isSymbolicLink() || (!f.isDirectory() && !expected.has(name)))
      throw Error('输出目录不干净，拒绝打包')
  }
  for (const name of [...assets.keys(), 'sw.js', 'release.txt']) {
    mkdirSync(dirname(join(target, name)), { recursive: true })
    copyFileSync(join('dist', name), join(target, name))
  }
  writeFileSync(join(target, 'web-update.txt'), content)
  writeFileSync(join(target, '.nojekyll'), '')
  console.log('已校验并签名', version, build, '发布目录', target)
}
