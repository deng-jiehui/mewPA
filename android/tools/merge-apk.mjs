import { readFileSync, writeFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'

const [, , apk, dex, output] = process.argv
const original = unzipSync(readFileSync(apk))
// Windows 的 AAPT2 独立打包路径可能使用反斜杠。Android 资源路径统一用正斜杠。
const contents = Object.fromEntries(
  Object.entries(original).map(([key, value]) => [key.replaceAll('\\', '/'), value]),
)
if (Object.keys(original).length !== Object.keys(contents).length) throw new Error('安装包路径冲突')
const classes = unzipSync(readFileSync(dex))
if (!contents['resources.arsc'] || !classes['classes.dex']) throw new Error('缺少资源或 DEX')
const resources = contents['resources.arsc']
delete contents['resources.arsc']
// 资源表使用未压缩的首个本地文件头，使数据从 4 字节对齐的地址开始。
const data = zipSync({ 'resources.arsc': [resources, { level: 0 }], ...contents, ...classes })
if ((30 + data[26] + 256 * data[27] + data[28] + 256 * data[29]) % 4 !== 0 || data[8] !== 0) {
  throw new Error('资源表未对齐')
}
writeFileSync(output, data)
