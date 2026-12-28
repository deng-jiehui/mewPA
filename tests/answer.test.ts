import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ResponseView } from '../src/ui/Turns'
import { emptyTrace, fresh, type Trace } from '../src/core/state'

function render(answer: string, method: Trace['method'] = 'grounded') {
  const html = renderToStaticMarkup(
    createElement(ResponseView, {
      turn: {
        id: 't',
        at: 1,
        question: '月球的平均半径是多少？',
        topic: 'research',
        answer,
        trace: { ...emptyTrace(1), method },
        evidence: [
          {
            url: 'https://zh.wikipedia.org/wiki/Moon',
            host: 'zh.wikipedia.org',
            title: '月球',
            snippet: '月球的平均半径',
            engine: '中文百科',
            kind: 'summary',
          },
        ],
      },
      v: fresh(),
      saved: false,
      go: () => {},
      toast: () => {},
      change: async () => true,
    }),
  )
  return html.split('<div class="answer-body">')[1]?.split('</div>')[0] ?? ''
}

test('真实联网回答的重点数字可读，来源仍可点开', () => {
  const html = render('月球的平均半径约为 **1,737.10 千米** [1]。')
  assert.match(html, /<strong>1,737\.10 千米<\/strong>/)
  assert.match(html, /href="https:\/\/zh\.wikipedia\.org\/wiki\/Moon"/)
  assert.doesNotMatch(html, /\*\*/)
})

test('强调中有引用时仍核对编号，不执行模型生成的 HTML', () => {
  const html = render('**月球 [1]** 和 **<img src=x>** [8]')
  assert.match(html, /<strong>月球 <a [^>]+>1<\/a><\/strong>/)
  assert.match(html, /<strong>&lt;img src=x&gt;<\/strong>/)
  assert.doesNotMatch(html, /<img/)
  assert.ok(html.includes('[8]'))
})

test('本机记录、检索原文、代码片段与未闭合星号保留原文', () => {
  assert.equal(render('**保留**', 'device'), '**保留**')
  assert.equal(render('**保留**', 'extract'), '**保留**')
  assert.equal(render('**未结束', 'model'), '**未结束')
  assert.ok(render('示例 ' + '\x60**保留**\x60', 'model').includes('**保留**'))
  assert.equal(render('**重点**', 'model'), '<strong>重点</strong>')
})
