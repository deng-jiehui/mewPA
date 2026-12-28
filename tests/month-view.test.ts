import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { spendDays, MonthChart, CategoryBars } from '../src/ledger/MonthChart'

test('月支出细柱保留真实日期、闰日和没有支出的日期', () => {
  assert.equal(spendDays('2027-02', {}).length, 28)
  const feb = spendDays('2028-02', { 3: 1450, 29: 2900, 30: 9999 })
  assert.equal(feb.length, 29)
  assert.equal(feb[2].amount, 1450)
  assert.equal(feb[2].proportion, 0.5)
  assert.equal(feb[28].proportion, 1)
  assert.equal(feb[27].proportion, 0)
  assert.equal(spendDays('2026-12', {})[30].proportion, 0)
})
test('图表可选择日期，默认突出最后一个有消费的日期，隐藏时不渲染数据或图形', () => {
  const props = { month: '2026-12', daily: { 3: 2335, 20: 10115 }, hidden: false }
  const chart = renderToStaticMarkup(createElement(MonthChart, props))
  assert.match(chart, /type="range"/)
  assert.match(chart, /value="20"/)
  assert.match(chart, /101\.15/)
  const hidden = renderToStaticMarkup(createElement(MonthChart, { ...props, hidden: true }))
  assert.doesNotMatch(hidden, /101\.15|23\.35|type="range"|height:/)
  const empty = renderToStaticMarkup(createElement(MonthChart, { ...props, daily: {} }))
  assert.match(empty, /暂无|还没有/)
  assert.doesNotMatch(empty, /type="range"/)
})
test('分类分组柱按消费金额同比例绘制，隐私模式不暴露占比', () => {
  const props = {
    colors: ['red', 'blue'],
    totals: [
      { category: '餐饮', amount: 4200 },
      { category: '交通', amount: 2100 },
    ],
    hidden: false,
  }
  const bars = renderToStaticMarkup(createElement(CategoryBars, props))
  assert.match(bars, /height:100%/)
  assert.match(bars, /height:50%/)
  assert.doesNotMatch(
    renderToStaticMarkup(createElement(CategoryBars, { ...props, hidden: true })),
    /height:/,
  )
})
