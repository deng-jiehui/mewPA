import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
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
          .filter((f) => f.isFile() && f.name !== 'sw.js')
          .map((f) => (f.parentPath + '/' + f.name).replaceAll('\\', '/').replace(/^.*?dist\//, ''))
          .sort()
        const hash = createHash('sha256')
        for (const p of paths) hash.update(p).update(readFileSync('dist/' + p))
        const worker = readFileSync('scripts/worker.js', 'utf8')
        writeFileSync(
          'dist/sw.js',
          'const FILES=' +
            JSON.stringify(paths) +
            ', VERSION="' +
            hash.update(worker).digest('hex').slice(0, 18) +
            '";\n' +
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
