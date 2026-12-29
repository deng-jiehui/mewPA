import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Toolkit } from '../src/ui/Toolkit'
const noop = () => {}
test('加号菜单支持独立的文件多选入口，已选图片时不能混发，旧入口保留', () => {
  const render = (remaining: number) =>
    renderToStaticMarkup(
      createElement(Toolkit, {
        close: noop,
        camera: noop,
        audio: noop,
        edit: noop,
        add: noop,
        enter: noop,
        pair: noop,
        addFiles: noop,
        fileSlots: 3,
        remaining,
        receipt: false,
        local: false,
        canSee: false,
        voice: false,
        toast: noop,
      }),
    )
  const markup = render(3)
  assert.match(markup, /aria-label="选择聊天文件"/)
  const picker = markup.match(/<input\b[^>]*aria-label="选择聊天文件"[^>]*>/)?.[0] || ''
  assert.match(picker, /multiple/)
  assert.match(picker, /\.pdf/)
  assert.match(picker, /\.docx/)
  assert.match(picker, /\.xlsx/)
  assert.match(picker, /\.pptx/)
  assert.match(picker, /\.txt/)
  for (const name of [
    '图片',
    '拍照',
    '文件',
    '音频',
    '小票记账',
    '日程',
    '导航',
    '短信',
    '邮件',
    '记一笔',
    '配对电脑',
  ])
    assert.ok(markup.includes(name))
  assert.match(
    render(2),
    /<button[^>]*disabled[^>]*aria-label="文件"|<button[^>]*aria-label="文件"[^>]*disabled/,
  )
})
