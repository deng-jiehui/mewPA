import test from 'node:test'
import assert from 'node:assert/strict'
import * as bills from '../src/ledger/bills.ts'
import { planBatch, summarize, validateEntry } from '../src/ledger/ledger.ts'

const wx = '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注'
const ali =
  '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,'
const stamp = '2026-11-08 12:13:14'
const prefix =
  '\uFEFF微信支付账单明细, ,\r\n姓名：[测试]\r\n--------------微信支付账单明细列表------------\n'

test('账单前导、引号、换行与 UTF-8 BOM 均可识别，输出不携带账号或订单号', async () => {
  const sample =
    prefix +
    wx +
    '\r\n' +
    stamp +
    ',商户消费,"春天,咖啡","拿铁""大杯""\n热",支出,¥19.80,零钱,支付成功,42000000000123456\t,私密单号,/\r\n'
  const report = await bills.parseCSV(sample)
  assert.equal(report.source, 'wechat')
  assert.equal(report.rows.length, 1)
  const row = validateEntry(report.rows[0])
  assert.equal(row.merchant, '春天,咖啡')
  assert.equal(row.description, '拿铁"大杯" 热')
  assert.equal(row.category, '餐饮')
  assert.equal(row.amountFen, 1980)
  assert.ok(!JSON.stringify(report).includes('42000000000123456'))
  assert.ok(!JSON.stringify(report).includes('私密单号'))
})

test('支付宝账户转账与商家退款分开计数，忽略余额转出、提现与失败', async () => {
  const sample = [
    '支付宝交易流水明细（无表头信息）',
    ali,
    stamp + ',餐饮美食,测试铺子,private@example.com,商品,支出,28.60,余额,交易成功,12345,abc,,',
    stamp + ',退款,测试铺子,private@example.com,退款,收入,5.60,余额,退款成功,12345,abc,,',
    stamp + ',转账红包,张先生,abc,转账,支出,23.40,余额,交易成功,34567,def,,',
    stamp + ',转账红包,张先生,abc,转账,收入,33.40,余额,交易成功,34568,dff,,',
    stamp + ',购物,商家,abc,房租,支出,400,余额,交易关闭,56789,ghi,,',
    stamp + ',其他,个人,abc,提现,不计收支,30,余额,提现成功,67890,jkl,,',
  ].join('\n')
  const report = await bills.parseCSV(sample)
  assert.equal(report.source, 'alipay')
  assert.equal(report.ignored, 2)
  assert.deepEqual(
    report.rows.map((r) => r.kind),
    ['expense', 'refund', 'transfer', 'income'],
  )
  assert.equal(report.rows[2].pending, 'transfer')
  assert.equal(planBatch([], report.rows).add.length, 4)
  assert.equal(summarize(report.rows, '2026-11').net, 2300)
  assert.ok(!JSON.stringify(report).includes('private@example.com'))
})

test('失败交易、撤销与无效金额不入账，未知状态与退款中的原交易必须确认', async () => {
  const sample = [
    wx,
    stamp + ',商户消费,某店,商品,支出,￥89.20,零钱,支付失败,55551,/,/',
    stamp + ',商户消费,某店,商品,支出,￥99,零钱,已撤销,55552,/,/',
    stamp + ',商户消费,某店,商品,支出,￥10.123,零钱,支付成功,55553,/,/',
    stamp + ',商户消费,某店,商品,支出,￥30,零钱,新状态,55554,/,/',
    stamp + ',商户消费,某店,商品,支出,￥31,零钱,已全额退款,55555,/,/',
    stamp + ',商户消费,某店,商品,支出,￥32,零钱,退款处理中,55556,/,/',
  ].join('\n')
  const report = await bills.parseCSV(sample)
  assert.equal(report.ignored, 2)
  assert.equal(report.invalid, 1)
  assert.equal(report.errors[0].line, 4)
  assert.ok(report.rows.every((r) => r.pending))
  assert.equal(report.rows.length, 3)
  assert.equal(summarize(report.rows, '2026-11').net, 0)
})

test('同秒同额缺少编号时按出现序号保留，再次导入去重', async () => {
  const row = stamp + ',商户消费,公交,交通,支出,2,零钱,支付成功,/,/,/'
  const a = await bills.parseCSV(wx + '\n' + row + '\n' + row)
  const b = await bills.parseCSV(prefix + wx + '\n' + row + '\n' + row)
  const first = planBatch([], a.rows)
  assert.equal(first.add.length, 2)
  assert.equal(planBatch(first.add, b.rows).duplicates, 2)
})

test('交易单号相同时即使描述不同也能去重，不同渠道之间相同单号不合并', async () => {
  const row = stamp + ',商户消费,商户,饮品,支出,2,零钱,支付成功,2026000000000000000001,/,/'
  const a = await bills.parseCSV(wx + '\n' + row)
  const b = await bills.parseCSV(wx + '\n' + row.replace('饮品', '饮料'))
  const c = await bills.parseCSV(
    ali + '\n' + stamp + ',餐饮,商户,对方,饮品,支出,2,余额,交易成功,2026000000000000000001,/,/,',
  )
  assert.equal(planBatch(a.rows, b.rows).duplicates, 1)
  assert.equal(planBatch(a.rows, c.rows).duplicates, 0)
})

test('识别国标编码，拒绝无表头、未闭合引号、PDF 与压缩包', async () => {
  assert.equal(bills.decodeCSV(Uint8Array.from([0xd6, 0xa7, 0xb8, 0xb6, 0xb1, 0xa6])), '支付宝')
  await assert.rejects(() => bills.parseCSV('姓名,金额\n李,10'), /表头/)
  await assert.rejects(() => bills.parseCSV(wx + '\n"abc'), /引号/)
  await assert.rejects(() => bills.parseFile(new File(['PK'], 'zip.zip')), /解压/)
  await assert.rejects(() => bills.parseFile(new File(['%PDF-'], 'unsafe.pdf')), /CSV/)
})

test('不同版本的支付宝和微信账单明确识别失败、充值和转账', async () => {
  const sample = [
    wx,
    stamp + ',微信红包,好友,红包,支出,￥99,零钱,已领取,55552,/,/',
    stamp + ',转账,好友,转账,支出,￥10.00,零钱,已退回,55553,/,/',
    stamp + ',零钱充值,本人,充值,支出,￥32,零钱,支付成功,55556,/,/',
  ].join('\n')
  const report = await bills.parseCSV(sample)
  assert.equal(report.ignored, 2)
  assert.equal(report.rows[0].pending, 'transfer')
})
test('表头顺序变化必须分文件处理，不能把两份错位记录一起写入', async () => {
  const data = [
    wx,
    stamp + ',商户消费,商户,饮品,支出,2,零钱,支付成功,222,/,/',
    wx.replace('交易类型,交易对方', '交易对方,交易类型'),
    stamp + ',商户,商户消费,饮品,支出,2,零钱,支付成功,333,/,/',
  ].join('\n')
  await assert.rejects(() => bills.parseCSV(data), /不同表头/)
})
