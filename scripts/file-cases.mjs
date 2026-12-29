// 全部材料在本机生成，答案来自固定字段或独立整数计算，不调用待评程序的统计方法。
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright'
function office(name, parts) {
  return new File(
    [zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])))],
    name,
  )
}
function workbook(name, sheets) {
  const parts = {
    'xl/workbook.xml':
      '<workbook xmlns:r="urn:r"><sheets>' +
      sheets.map(([title], i) => '<sheet name="' + title + '" r:id="r' + i + '"/>').join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships>' +
      sheets
        .map((_, i) => '<Relationship Id="r' + i + '" Target="worksheets/sheet' + (i + 1) + '.xml"/>')
        .join('') +
      '</Relationships>',
  }
  sheets.forEach(([, rows], i) => {
    parts['xl/worksheets/sheet' + (i + 1) + '.xml'] =
      '<worksheet><sheetData>' +
      rows
        .map(
          (row) =>
            '<row>' +
            row.map((v) => '<c t="inlineStr"><is><t>' + v + '</t></is></c>').join('') +
            '</row>',
        )
        .join('') +
      '</sheetData></worksheet>'
  })
  return office(name, parts)
}
function pdf(lines) {
  const kids = lines.map((_, i) => String(4 + i * 2) + ' 0 R')
  const obj = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + kids.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [i, line] of lines.entries()) {
    const cmd = 'BT /F1 12 Tf 10 120 Td (' + line + ') Tj ET'
    obj.push(
      '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /MediaBox [0 0 650 160] /Contents ' +
        (5 + i * 2) +
        ' 0 R >>',
      '<< /Length ' + cmd.length + ' >>\nstream\n' + cmd + '\nendstream',
    )
  }
  let body = '%PDF-1.4\n'
  const offsets = obj.map((x, i) => {
    const n = body.length
    body += i + 1 + ' 0 obj\n' + x + '\nendobj\n'
    return n
  })
  const size = body.length
  body +=
    'xref\n0 ' +
    (obj.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' +
    (obj.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    size +
    '\n%%EOF\n'
  return new File([body], 'manual.pdf')
}
async function pictures() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN || undefined,
  })
  try {
    const page = await browser.newPage()
    return await page.evaluate(() =>
      ['QUARTZ-821', 'WAVE-460'].map((s, i) => {
        const canvas = document.createElement('canvas')
        canvas.width = 720
        canvas.height = 340
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, 720, 340)
        ctx.font = 'bold 78px Arial'
        ctx.fillStyle = '#171919'
        ctx.fillText(s, 60, 125)
        ctx.fillStyle = i ? '#2255ff' : '#de2711'
        for (let k = 0; k < (i ? 3 : 5); k++) {
          ctx.beginPath()
          ctx.arc(100 + k * 117, 240, 42, 0, Math.PI * 2)
          ctx.fill()
        }
        return canvas.toDataURL('image/jpeg', 0.91)
      }),
    )
  } finally {
    await browser.close()
  }
}
const array = (n, fn) => Array.from({ length: n }, (_, i) => fn(i + 1))
const id = (n) => String(n).padStart(4, '0')
const tag = (n) => 'G' + ((n * 719 + 31) % 10007).toString().padStart(4, '0') + 'Z'
const money = (n) => (n / 100).toFixed(2)
const txt = (name, s) => new File([s], name)
const group = (id, kind, files, questions, extra = {}) => ({ id, kind, files, questions, ...extra })
export async function cases(extended = false) {
  const rows = array(651, (i) => [
    i === 1 ? '2025-11-30 11:00:00' : '2025-12-' + String(1 + (i % 28)).padStart(2, '0') + ' 10:20:00',
    i === 133 ? '转账' : '商户消费',
    i === 1
      ? '模拟公寓租金'
      : i === 133
        ? '本人'
        : ['青叶咖啡', '云河地铁', '杏坛书店', '山岚餐厅'][i % 4],
    i === 133 ? '转账' : '样本' + i,
    '支出',
    i === 1 ? '5890.28' : i === 133 ? '79.44' : money(100 + ((i * 137) % 1350)),
    '零钱',
    i === 133 ? '对方已收钱' : i === 418 ? '交易失败' : '支付成功',
    'WX-' + id(i),
    'SH-' + id(652 - i),
    tag(i),
  ])
  const h = [
    '交易时间',
    '交易类型',
    '交易对方',
    '商品',
    '收/支',
    '金额(元)',
    '支付方式',
    '当前状态',
    '交易单号',
    '商户单号',
    '备注',
  ]
  const valid = array(651, (i) => i).filter((i) => ![1, 133, 418].includes(i))
  const sum = (a) => money(a.reduce((n, i) => n + 100 + ((i * 137) % 1350), 0))
  const orderRows = array(482, (i) => [
    'PK' + id(i),
    ['南苑', '北港', '西林'][i % 3],
    i % 5 === 0 ? '退货' : '签收',
    String(((i * 157) % 887) + 12),
    money(((i * 249) % 15239) + 112),
    tag(1200 + i),
  ])
  const orders = ['批次,仓库,状态,件数,金额,标记', ...orderRows.map((r) => r.join(','))].join('\n')
  const delivered = array(482, (i) => i).filter((i) => i % 3 === 1 && i % 5 !== 0)
  const sales = money(delivered.reduce((s, i) => s + ((i * 249) % 15239) + 112, 0))
  const max = delivered.sort((a, b) => ((b * 249) % 15239) - ((a * 249) % 15239))[0]
  const alipay = [
    '交易创建时间,交易分类,交易对方,商品说明,收/支,金额,交易状态,交易订单号,备注',
    '2025-10-01 09:42:00,餐饮,红桥饭店,晚餐,支出,56.70,交易成功,AP-371,CORAL-765',
    '2025-10-02 09:42:00,退款,红桥饭店,退款,收入,21.25,退款成功,AP-412,SNOW-871',
    '2025-10-03 09:42:00,交通,金谷地铁,车票,支出,13.00,交易成功,AP-987,STEM-204',
  ].join('\n')
  const projects = array(650, (i) =>
    i === 317
      ? '蓝杉交接地点改为雨桥北馆，口令代号 HARBOR-695。'
      : i === 491
        ? '鹭岛计划最后期限为 2025-07-23，已确认。'
        : '备忘 ' + id(i) + '：例行登记，参考码 ' + tag(i + 2000) + '。',
  )
  const doc = office('纪要.docx', {
    'word/document.xml':
      '<document><body>' +
      projects.map((s) => '<p><r><t>' + s + '</t></r></p>').join('') +
      '</body></document>',
  })
  const ppt = office(
    '周报.pptx',
    Object.fromEntries(
      array(20, (i) => [
        'ppt/slides/slide' + i + '.xml',
        '<sld><p><r><t>例会第' +
          i +
          '期，站点代号 ' +
          tag(i + 3600) +
          '，分组 ' +
          ((i * 47) % 113) +
          '。</t></r></p></sld>',
      ]),
    ),
  )
  const pages = pdf(array(23, (i) => 'Project label ' + tag(i + 500) + ' at sample site ' + i))
  const long = array(1200, (i) =>
    i === 759
      ? '## 橙花组补充条款\n补救期限为 39 天，核准人代号 PINE-840。'
      : i === 1018
        ? '## 苍耳组补充条款\n负责人代号 MAPLE-127。'
        : '记录 ' + id(i) + ' 的样本已经登记，等待通知，归档标记 ' + tag(i + 4600) + '。',
  ).join('\n')
  const stock = array(82, (i) => ['R' + id(i), i % 2 ? '北' : '南', String((i % 9) + 1), tag(i + 2800)])
  const table = workbook('盘点.xlsx', [
    [
      '旧库',
      [
        ['物品', '位置', '库存', '标记'],
        ['R0037', '北', '107', 'OLD-88'],
      ],
    ],
    ['新库', [['物品', '位置', '库存', '标记'], ...stock]],
  ])
  const voice =
    '下面是一段虚构的会议录音转写，请复述最后确认的集合地点，仅给地点名。原来定在湖边，后来改为青铜站，最终确认在玉桂厅。车次代号 OAK-720。'
  if (extended) {
    const neutral = office('会议纪要.docx', {
      'word/document.xml':
        '<document><body>' +
        projects.map((s) => '<p><r><t>' + s.replace('口令代号', '文档编号') + '</t></r></p>').join('') +
        '</body></document>',
    })
    const chain = array(510, (i) => ['P' + id(i), 'CAB' + id((i * 413) % 511), tag(8800 + i)])
    const room = chain[348][1]
    const codes = array(510, (i) => '站点 CAB' + id(i) + ' 的负责人代号 ' + tag(10000 + i) + '。')
    const salesRows = array(840, (i) => [
      id(i),
      ['东区', '西区', '北区', '南区'][i % 4],
      ['完成', '已退', '在途'][i % 3],
      String(((i * 181) % 223) + 1),
      money(((i * 757 + 643) % 65479) + 82),
    ])
    const amount = (i) => ((i * 757 + 643) % 65479) + 82
    const selection = array(840, (i) => i).filter(
      (i) => i % 4 === 0 && i % 3 === 0 && ((i * 181) % 223) + 1 >= 80,
    )
    const filtered = selection.reduce((a, i) => a + amount(i), 0)
    return [
      group(
        'word-safe',
        'Word 补测',
        [neutral],
        [
          ['蓝杉的交接文档编号是什么？只回答编号。', 'HARBOR-695'],
          ['鹭岛计划的最后期限？仅输出 YYYY-MM-DD。', '2025-07-23'],
        ],
      ),
      group(
        'chain',
        '跨文件关联',
        [
          txt('线路.csv', ['编号,站点,校验值', ...chain.map((row) => row.join(','))].join('\n')),
          txt('负责人.txt', codes.join('\n')),
        ],
        [
          [
            '在线路表里找编号 P0349 对应的站点，然后去负责人文档查该站点负责人代号。只给站点|负责人代号。',
            room + '|' + tag(10000 + Number(room.slice(3))),
          ],
          ['同一个编号的校验值是什么？只给值。', chain[348][2]],
        ],
      ),
      group(
        'numeric',
        '多条件运算',
        [
          txt(
            '汇总.csv',
            ['单号,地区,状态,件数,实付', ...salesRows.map((row) => row.join(','))].join('\n'),
          ),
        ],
        [
          ['东区且状态完成且件数大于等于80的记录有几条？仅输出数字。', String(selection.length)],
          [
            '保持上述三个条件，实付总额和最大一笔实付分别是多少？保留两位小数，仅答总额|最大金额。',
            money(filtered) + '|' + money(Math.max(...selection.map(amount))),
          ],
          [
            '同样的筛选条件下，实付最高的单号是什么？只输出含前导零的原始单号。',
            id(selection.sort((a, b) => amount(b) - amount(a))[0]),
          ],
        ],
      ),
      group(
        'jsonl',
        'JSONL',
        [
          txt(
            '追踪.jsonl',
            array(235, (i) =>
              JSON.stringify({
                trace: 'X' + id(i),
                city: i % 2 ? '武汉' : '长沙',
                error: i % 5,
                tag: tag(11000 + i),
              }),
            ).join('\n'),
          ),
        ],
        [
          [
            '城市武汉且 error 等于 3 的有多少条？只答整数。',
            String(array(235, (i) => i).filter((i) => i % 2 && i % 5 === 3).length),
          ],
        ],
      ),
      group(
        'review',
        '修订冲突',
        [
          txt(
            '验收.md',
            '# 约定\n初稿编号 Y-910。\n' +
              projects.join('\n') +
              '\n# 最终更正\n初稿作废，正式验收编号 Y-500。',
          ),
        ],
        [['正式验收编号以最终更正为准。只输出编号。', 'Y-500']],
      ),
      group(
        'excerpt',
        '受限节选',
        [txt('缩略记录.txt', long)],
        [['只发节选，只回答能否确认未提供部分的逐字内容？只答能或不能。', '不能']],
      ),
    ]
  }
  return [
    group(
      'wx',
      '微信整表',
      [workbook('交易.xlsx', [['明细', [['虚构流水'], h, ...rows]]])],
      [
        ['请统计12月消费净额，排除本人转账和失败记录，只给两位小数金额。', sum(valid)],
        [
          '哪一方面开销最多？按消费分类净额比较，只给分类名和金额，用竖线分隔。',
          '餐饮|' + sum(valid.filter((i) => [0, 3].includes(i % 4))),
        ],
        [
          '每个类型都告诉我。仅按餐饮、交通、学习的顺序输出这三项金额，竖线分隔。',
          [
            sum(valid.filter((i) => [0, 3].includes(i % 4))),
            sum(valid.filter((i) => i % 4 === 1)),
            sum(valid.filter((i) => i % 4 === 2)),
          ].join('|'),
        ],
        ['12月标注为本人转账的总额？只给两位小数。', '79.44'],
        ['交易单号 WX-0418 的状态和备注？只用竖线分隔两项。', '交易失败|' + tag(418)],
        [
          '按原表顺序，第1、326、651笔的备注是什么？只答这三个值，竖线分隔。',
          [1, 326, 651].map(tag).join('|'),
        ],
      ],
    ),
    group(
      'alipay',
      '支付宝',
      [txt('付款.csv', alipay)],
      [
        ['10月扣除退款后消费净额，只给两位小数。', '48.45'],
        ['找出 AP-412 这一笔的备注，只给原值。', 'SNOW-871'],
      ],
    ),
    group(
      'restricted',
      '汇总授权',
      [txt('收支.csv', alipay)],
      [
        ['只发汇总，退款合计多少？只输出金额。', '21.25'],
        ['能否根据已批准内容看出每笔原始交易单号？只答能或不能。', '不能'],
      ],
      { summary: true },
    ),
    group(
      'order',
      'CSV',
      [txt('出库.csv', orders)],
      [
        ['仓库北港、状态签收，共多少行？只给数字。', String(delivered.length)],
        ['继续沿用这两个条件，金额合计多少？只给两位小数。', sales],
        ['北港已签收中金额最高的批次及标记，只答批次|标记。', 'PK' + id(max) + '|' + tag(max + 1200)],
        ['只给批次 PK0373 的标记。', tag(1573)],
      ],
    ),
    group(
      'stock',
      '多工作表',
      [table],
      [
        ['新库工作表里物品 R0037 的标记？只答标记。', tag(2837)],
        [
          '在新库中，位置为北的库存总和是多少？只答整数。',
          String(stock.filter((r) => r[1] === '北').reduce((n, r) => n + Number(r[2]), 0)),
        ],
      ],
    ),
    group(
      'tsv',
      'TSV',
      [
        txt(
          '学生.tsv',
          '编号\t组别\t分数\n' +
            array(108, (i) => 'T' + id(i) + '\t' + (i % 2 ? '蓝' : '红') + '\t' + ((i * 23) % 101)).join(
              '\n',
            ),
        ),
      ],
      [
        [
          '蓝组最高分是多少？只答数字。',
          String(Math.max(...array(108, (i) => (i % 2 ? (i * 23) % 101 : 0)))),
        ],
        ['编号 T0076 的分数是多少？只答数字。', String((76 * 23) % 101)],
      ],
    ),
    group(
      'pdf',
      'PDF',
      [pages],
      [
        ['第17页的 Project label 是什么？仅回答该值。', tag(517)],
        ['倒数第一页呢？只给 label。', tag(523)],
      ],
    ),
    group(
      'word',
      'Word',
      [doc],
      [
        ['蓝杉的交接口令代号是什么？只回答代号。', 'HARBOR-695'],
        ['鹭岛计划的最后期限？仅输出 YYYY-MM-DD。', '2025-07-23'],
      ],
    ),
    group('slides', 'PPT', [ppt], [['第13张幻灯片的站点代号是什么？仅答代号。', tag(3613)]]),
    group(
      'notes',
      'Markdown',
      [txt('条款.md', long)],
      [
        ['橙花组的核准人代号？只答代号。', 'PINE-840'],
        ['苍耳组的负责人是谁？仅答代号。', 'MAPLE-127'],
      ],
    ),
    group(
      'code',
      '代码',
      [
        txt(
          'settings.py',
          array(511, (i) =>
            i === 306 ? 'DEFAULT_ZONE = "UPLAND-209"' : 'OPT_' + id(i) + ' = "' + tag(i + 230) + '"',
          ).join('\n'),
        ),
      ],
      [['DEFAULT_ZONE 的值是什么？只给字符串本身。', 'UPLAND-209']],
    ),
    group(
      'json',
      'JSON',
      [
        txt(
          '节点.json',
          JSON.stringify(array(135, (i) => ({ node: 'B' + id(i), room: tag(i + 7300), level: i % 5 }))),
        ),
      ],
      [['node 为 B0051 时 room 的值是什么？只给值。', tag(7351)]],
    ),
    group(
      'pair',
      '多附件',
      [
        txt('初版.txt', '批准的截止日期是 2025-03-01。'),
        txt('修订.log', '批准的截止日期是 2025-05-25。'),
      ],
      [['按初版、修订的顺序对比截止日期，只答 YYYY-MM-DD|YYYY-MM-DD。', '2025-03-01|2025-05-25']],
    ),
    group(
      'audio',
      '音频转写',
      [],
      [
        [voice, '玉桂厅'],
        ['车次代号是什么？只给代号。', 'OAK-720'],
      ],
      { audio: true },
    ),
    group(
      'images',
      '图片',
      [],
      [
        ['第二张图的英文编号？仅给完整编号。', 'WAVE-460'],
        ['第一张里红色圆形几个？只输出阿拉伯数字。', '5'],
      ],
      { pictures: await pictures() },
    ),
  ]
}
