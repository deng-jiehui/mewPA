import { execFile } from 'node:child_process'
import { addressRecord } from '../src/core/remember'

// 不切换开发工作区或写暂存区。只更新本机对应的一条密文，拒绝覆盖并发发布。
const remote = 'https://github.com/deng-jiehui/mewPA.git'
function git(args: string[], input?: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      {
        windowsHide: true,
        timeout: 45000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      },
      (err, out) => {
        if (err) reject(Error('更新地址失败'))
        else resolve(out.trim())
      },
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}
export async function publishAddress(
  invite: string,
  id: string,
  endpoint: string,
  current: () => boolean,
) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw Error('地址标识无效')
  const file = 'route-' + id + '.txt'
  const encrypted = await addressRecord(invite, id, endpoint)
  await git(['fetch', '--no-tags', remote, 'refs/heads/gh-pages:refs/remotes/origin/gh-pages'])
  const parent = await git(['rev-parse', 'refs/remotes/origin/gh-pages'])
  const entries = (await git(['ls-tree', parent])).split('\n').filter((s) => !s.endsWith('\t' + file))
  const blob = await git(['hash-object', '-w', '--stdin'], encrypted)
  const tree = await git(['mktree'], [...entries, '100644 blob ' + blob + '\t' + file].join('\n') + '\n')
  const commit = await git(['commit-tree', tree, '-p', parent, '-m', '更新 mewPA 加密连接地址'])
  if ((await git(['diff', '--name-only', parent, commit])) !== file) throw Error('站点变化超出范围')
  if (current()) await git(['push', remote, commit + ':refs/heads/gh-pages'])
}
