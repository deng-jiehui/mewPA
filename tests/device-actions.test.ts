import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createCalendar,
  deviceAction,
  draftLink,
  newAction,
  validateAction,
} from '../src/actions/device'
import { commitResult, runAgent } from '../src/core/agent'
import { fresh } from '../src/core/state'

const now = new Date(2026, 11, 31, 18, 35)
test('在聊天里解析跨年日程，不默默根据含糊的时间创建日程', () => {
  const p = deviceAction('明天下午三点提醒我开项目会，持续90分钟', now)
  assert.equal(p?.kind, 'calendar')
  if (p?.kind !== 'calendar') throw Error()
  assert.equal(p.date, '2027-01-01')
  assert.equal(p.time, '15:00')
  assert.equal(p.minutes, 90)
  assert.equal(p.title, '开项目会')
  const next = deviceAction('下周一早上9点安排周会', now)
  assert.ok(next?.kind === 'calendar' && next.date === '2027-01-04' && next.time === '09:00')
  const uncertain = deviceAction('明天提醒我交材料', now)
  assert.ok(uncertain?.kind === 'calendar' && !uncertain.time)
  assert.throws(() => validateAction(uncertain))
  const date = deviceAction('添加日程 2027-01-08 10:30 医院复查', now)
  assert.ok(
    date?.kind === 'calendar' &&
      date.title === '医院复查' &&
      date.time === '10:30' &&
      date.date === '2027-01-08',
  )
  for (const q of [
    '教我怎么创建日程',
    '查一下日历软件',
    '帮我搜索高德地图怎么用',
    '不要发短信',
    '请不要提醒我',
  ])
    assert.equal(deviceAction(q, now), undefined)
})
test('导出的日历跨日时长正确，中文折行且不会由标题注入额外事件', () => {
  const p = {
    ...newAction('calendar', now),
    kind: 'calendar' as const,
    title: '会议，确认;预算,进度\\表\nBEGIN:VEVENT' + '新'.repeat(72),
    time: '23:45',
    date: '2026-12-31',
    minutes: 60,
    location: '第一会议室',
  }
  const ics = createCalendar(p, now)
  assert.equal(ics.match(/\r\nBEGIN:VEVENT\r\n/g)?.length, 1)
  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'))
  assert.ok(ics.includes('BEGIN:VALARM'))
  const date = (field: string) =>
    new Date(
      ics
        .match(new RegExp(field + ':(\\d{8}T\\d{6}Z)'))![1]
        .replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'),
    )
  assert.equal(date('DTSTART').getTime(), new Date(2026, 11, 31, 23, 45).getTime())
  assert.equal(date('DTEND').getTime() - date('DTSTART').getTime(), 3600000)
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
  assert.match(ics.replaceAll('\r\n ', ''), /预算\\,进度/)
  assert.throws(() => createCalendar({ ...p, date: '2027-02-30' }))
})
test('地图用指定目的地，短信、邮件只生成可编辑草稿，不能注入抄送地址', () => {
  const m = deviceAction('导航到杭州东站', now)
  assert.ok(m?.kind === 'map' && m.destination === '杭州东站')
  const d = new URL(draftLink({ ...m, provider: 'apple' }))
  assert.equal(d.hostname, 'maps.apple.com')
  assert.equal(d.searchParams.get('daddr'), '杭州东站')
  assert.equal(
    new URL(draftLink({ ...m, provider: 'google' })).searchParams.get('destination'),
    '杭州东站',
  )
  const sms = deviceAction('给 13800138000 发短信：我晚十分钟到。', now)
  assert.ok(sms?.kind === 'sms' && sms.to === '13800138000' && sms.body === '我晚十分钟到。')
  assert.ok(draftLink(sms).startsWith('sms:13800138000'))
  const mail = deviceAction('给 alice@example.com 写邮件，主题：明天的安排，正文：10 点见 & 带电脑', now)
  assert.ok(mail?.kind === 'mail' && mail.to === 'alice@example.com')
  const link = new URL(draftLink(mail))
  assert.equal(link.protocol, 'mailto:')
  assert.equal(link.searchParams.get('subject'), '明天的安排')
  assert.equal(link.searchParams.get('body'), '10 点见 & 带电脑')
  assert.throws(() => draftLink({ ...mail, to: 'a@example.com?bcc=x@example.com' }))
  assert.throws(() => draftLink({ ...mail, subject: '开会\nBcc: x@example.com' }))
  assert.throws(() => draftLink({ ...sms, to: '123?body=bypass' }))
})
test('设备操作优先本机处理，搜索、模型和历史记录均不接收草稿', async () => {
  const v = fresh()
  Object.assign(v.settings, { useModel: true, model: 'M', endpoint: 'https://example.com/v1' })
  const requests: string[] = []
  for (const [text, kind] of [
    ['导航到西湖', 'map'],
    ['给13800138000发短信：快到啦', 'sms'],
    ['明天上午9点提醒我体检', 'calendar'],
    ['帮我给 bob@example.org 发邮件：收到', 'mail'],
  ]) {
    const result = await runAgent(v, text, {
      mode: 'web',
      ledger: async () => null,
      fetcher: async (url) => {
        requests.push(String(url))
        return Response.json({})
      },
    })
    assert.equal(result.turn.task?.kind, kind, text)
    assert.ok(result.volatile && result.turn.localOnly)
    commitResult(v, 'x', result)
  }
  assert.equal(v.chats.length, 0)
  assert.deepEqual(requests, [])
})
