import test from 'node:test'
import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
import { zipSync, strToU8 } from 'fflate'
import * as bills from '../src/ledger/bills.ts'
Object.defineProperty(globalThis, 'DOMParser', { value: DOMParser, configurable: true })

const fields = [
  '交易时间',
  '交易类型',
  '交易对方',
  '商品',
  '收/支',
  '金额(元)',
  '支付方式',
  '当前状态',
  '交易单号',
  '商户消费',
  '测试咖啡',
  '冷萃',
  '支出',
  '零钱',
  '支付成功',
  '4200990000000000012999',
]
const strings = '<sst>' + fields.map((w) => '<si><t>' + w + '</t></si>').join('') + '</sst>'
const serial = Date.UTC(2026, 10, 8, 12, 13, 14) / 86400000 + 25569
const cell = (pos: string, x: number, t = 's') => '<c r="' + pos + '" t="' + t + '"><v>' + x + '</v></c>'
const header = fields
  .slice(0, 9)
  .map((_, i) => cell(String.fromCharCode(65 + i) + 17, i))
  .join('')
const row =
  cell('A18', serial, 'n') +
  cell('B18', 9) +
  cell('C18', 10) +
  cell('D18', 11) +
  cell('E18', 12) +
  cell('F18', 19.8, 'n') +
  cell('G18', 13) +
  cell('H18', 14) +
  cell('I18', 15)
const xml =
  '<worksheet><sheetData><row r="17">' +
  header +
  '</row><row r="18">' +
  row +
  '</row></sheetData></worksheet>'
const book = (body: string) =>
  new File(
    [
      new Uint8Array(
        zipSync({
          'xl/worksheets/sheet1.xml': strToU8(body),
          'xl/sharedStrings.xml': strToU8(strings),
        }),
      ),
    ],
    'demo.xlsx',
  )

test('支持微信 Excel 序列日期、长单号与共享文本', async () => {
  const result = await bills.parseFile(book(xml))
  assert.equal(result.rows[0].amountFen, 1980)
  assert.equal(result.rows[0].occurredAt, '2026-11-08 12:13:14')
  assert.equal(result.rows[0].merchant, '测试咖啡')
  assert.ok(!JSON.stringify(result).includes('4200990000000000012999'))
})
test('拒绝 XML 实体声明与计算公式', async () => {
  await assert.rejects(() => bills.parseFile(book('<!DOCTYPE root>' + xml)), /XML/)
  await assert.rejects(
    () => bills.parseFile(book(xml.replace('<v>19.8', '<f>sum(1,2)</f><v>19.8'))),
    /公式/,
  )
})
