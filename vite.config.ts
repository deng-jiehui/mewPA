import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { descriptor } from './scripts/webRelease.ts'
import { notices } from './scripts/notices.ts'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const csp =
  "default-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'"
export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'device-shell',
      apply: 'build',
      transformIndexHtml(html) {
        return html.replace(
          '<head>',
          '<head><meta http-equiv="Content-Security-Policy" content="' + csp + '">',
        )
      },
      closeBundle() {
        notices()
        const paths = readdirSync('dist', { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== 'sw.js' && f.name !== 'release.txt')
          .map((f) => (f.parentPath + '/' + f.name).replaceAll('\\', '/').replace(/^.*?dist\//, ''))
          .sort()
        const version: string = JSON.parse(readFileSync('package.json', 'utf8')).version
        const minimum = 1
        const hash = createHash('sha256').update(version).update(String(minimum))
        const files = new Map<string, Buffer>()
        for (const p of paths) {
          const bytes = readFileSync('dist/' + p)
          files.set(p, bytes)
          hash.update(p).update(bytes)
        }
        const worker = readFileSync('scripts/worker.js', 'utf8')
        const build = hash.update(worker).digest('hex').slice(0, 18)
        const html = Buffer.from(
          files
            .get('index.html')!
            .toString()
            .replace(
              '<head>',
              '<head><meta name="mewpa-build" content="' + build + '" data-release="' + version + '">',
            ),
        )
        writeFileSync('dist/index.html', html)
        files.set('index.html', html)
        const manifest = Buffer.from(descriptor(version, minimum, build, files))
        writeFileSync('dist/release.txt', manifest)
        files.set('release.txt', manifest)
        const integrity = Object.fromEntries(
          [...files].map(([path, bytes]) => [
            path,
            'sha256-' + createHash('sha256').update(bytes).digest('base64'),
          ]),
        )
        writeFileSync(
          'dist/sw.js',
          'const FILES=' +
            JSON.stringify([...files.keys()]) +
            ', VERSION="' +
            build +
            '", RELEASE=' +
            JSON.stringify(version) +
            ', INTEGRITY=' +
            JSON.stringify(integrity) +
            ';\n' +
            worker,
        )
      },
    },
  ],
  build: {
    target: ['chrome100', 'safari16'],
    cssTarget: 'safari16',
    sourcemap: false,
    // 界面频繁迭代时，保持 React 运行时的资源地址稳定。
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
})
