import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { Welcome } from '../src/ui/Welcome'

const base = {
  nickname: '小满',
  remember: true,
  start: () => {},
  model: '',
  paired: false,
  privateMode: false,
}
test('本机首页能分辨已可用的功能和需要配对的对话，直接提供扫码入口和四个动作', () => {
  const text = renderToStaticMarkup(createElement(Welcome, base))
  assert.match(text, /本机模式/)
  assert.match(text, /扫码配对/)
  assert.match(text, /AI 对话/)
  assert.match(text, /联网搜索/)
  assert.match(text, /记一笔/)
  assert.match(text, /本月花销/)
  assert.match(text, /记住偏好/)
  assert.doesNotMatch(text, /电脑已配对/)
})
test('配对成功、过期和临时对话展示不同能力；不把未验证的直连模型标为已配对', () => {
  const view = (extra: Partial<Parameters<typeof Welcome>[0]>) =>
    renderToStaticMarkup(createElement(Welcome, { ...base, model: 'test-chat', ...extra }))
  const paired = view({ paired: true, expiresAt: Date.now() + 3000000 })
  assert.match(paired, /电脑已配对/)
  assert.match(paired, /test-chat/)
  assert.doesNotMatch(paired, /扫码配对/)
  assert.match(view({ paired: true, expiresAt: 100 }), /已到期/)
  assert.doesNotMatch(view({}), /电脑已配对/)
  assert.doesNotMatch(view({ privateMode: true }), /记住偏好/)
  assert.doesNotMatch(view({ remember: false }), /记住偏好/)
})
