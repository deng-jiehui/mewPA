// 和旧配对界面用例共用相同的本机 HTTPS 模拟网络。仅上游模型响应由这里提供。
import assert from 'node:assert/strict'
const requests = []
const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n'
export async function agentFixture(url, init) {
  assert.equal(url, 'https://gateway.example/v1/responses')
  const body = JSON.parse(init.body)
  requests.push(body)
  const prompt = body.input[0].content
  const prior = body.input.filter((i) => i.type === 'function_call_output')
  if (!prior.length) {
    let name = 'summarize_bill',
      args = { file: 1, group: 'category' }
    if (prompt.includes('最后一笔')) {
      name = 'query_table'
      args = { file: 1, rows: [3], columns: ['备注'] }
    } else if (prompt.includes('查找标记')) {
      name = 'search_file'
      args = { file: 1, query: '起点' }
    } else if (prompt.includes('蓝桥代号')) {
      name = 'read_file'
      args = { file: 1 }
    }
    const item = {
      type: 'function_call',
      name,
      arguments: JSON.stringify(args),
      call_id: 'call_' + requests.length,
    }
    return new Response(
      event({ type: 'response.output_item.done', item }) +
        event({ type: 'response.completed', response: { status: 'completed', output: [item] } }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  const data = prior[0].output
  const answer = data.includes('岩松')
    ? '最后一笔的备注是岩松。'
    : data.includes('起点')
      ? '起点在南门。'
      : data.includes('JADE')
        ? '代号是 JADE。'
        : '餐饮 16.50 元，交通 3.00 元。'
  const payload =
    event({ type: 'response.output_text.delta', delta: answer.slice(0, 3) }) +
    event({ type: 'response.output_text.delta', delta: answer.slice(3) }) +
    event({
      type: 'response.completed',
      response: {
        status: 'completed',
        output: [
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] },
        ],
      },
    })
  return new Response(payload, { headers: { 'content-type': 'text/event-stream' } })
}
export async function checkFileAgent({ page, tap, button, send, attach, link, errors }) {
  const sample = [
    '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,备注',
    '2025-11-30 08:00:10,商户消费,蓝光房租,租金,支出,2500,零钱,支付成功,F-1,保密备忘',
    '2025-12-01 08:00:10,商户消费,绿叶咖啡,茶饮,支出,16.50,零钱,支付成功,F-2,风铃',
    '2025-12-03 08:00:10,商户消费,北风地铁,乘车,支出,3,零钱,支付成功,F-3,岩松',
  ].join('\n')
  const attachText = async (name, t) =>
    attach('文件', { name, mimeType: 'text/plain', buffer: Buffer.from(t) })
  const waitAnswer = async (s) => {
    await page.locator('.live-reply').waitFor({ state: 'hidden' })
    await page.getByText(s, { exact: true }).last().waitFor()
  }
  const history = async (title) => {
    await tap('对话历史')
    await page.locator('.hist-row').filter({ hasText: title }).locator('button').first().tap()
    await button('本对话附件').waitFor()
  }
  await attachText('模拟账单.csv', sample)
  await send('12月消费分类有哪些？')
  await button('授权整表').waitFor()
  assert.equal(requests.length, 0)
  await tap('授权整表')
  await waitAnswer('餐饮 16.50 元，交通 3.00 元。')
  assert.match(await page.locator('.turn .file-details').last().innerText(), /已授权整表/)
  assert.equal(requests.length, 2)
  assert.doesNotMatch(JSON.stringify(requests), /绿叶咖啡|保密备忘|岩松|模拟账单/)
  assert.match(JSON.stringify(requests[1]), /16\.50/)
  await send('最后一笔的备注呢？')
  await waitAnswer('最后一笔的备注是岩松。')
  assert.equal(requests.length, 4)
  assert.doesNotMatch(JSON.stringify(requests), /保密备忘|风铃|北风地铁/)
  assert.match(JSON.stringify(requests[3]), /岩松/)
  assert.doesNotMatch(await page.locator('.transcript').innerText(), /call_|query_table|summarize_bill/)
  await tap('依据')
  await page
    .getByRole('dialog')
    .getByText(/筛选表格/)
    .waitFor()
  await tap('关闭')
  await tap('新对话')
  await attachText('资料.md', '一行说明\n起点在南门。')
  await send('查找标记')
  await waitAnswer('起点在南门。')
  assert.doesNotMatch(JSON.stringify(requests.slice(4)), /餐饮|F-1|岩松/)
  await tap('新对话')
  await attachText('蓝桥.txt', 'JADE')
  await send('蓝桥代号')
  await waitAnswer('代号是 JADE。')
  await tap('设置')
  await tap('重新扫码配对')
  await page.locator('[placeholder="粘贴配对链接"]').fill(link)
  await tap('确认配对')
  await page.locator('.assistant-status.ready').waitFor()
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await history('蓝桥代号')
  const n = requests.length
  await send('再问蓝桥代号')
  await button('允许引用').waitFor()
  await tap('取消')
  assert.equal(requests.length, n)
  await send('再问蓝桥代号')
  await tap('允许引用')
  await waitAnswer('代号是 JADE。')
  assert.equal(requests.length, n + 2)
  assert.doesNotMatch(JSON.stringify(requests[n]), /JADE/)
  await page.reload()
  await page.locator('.assistant-status.ready').waitFor()
  await history('蓝桥代号')
  await send('蓝桥代号是什么')
  await waitAnswer('代号是 JADE。')
  assert.equal(requests.length, n + 4)
  assert.deepEqual(errors, [])
  console.log('按需核算、精确行列、检索、调用记录、换电脑拒绝及重新授权和持久化通过')
}
