import { localStamp, nowLocal } from '../ledger/ledger'

export type CalendarDraft = {
  kind: 'calendar'
  title: string
  location: string
  date: string
  time: string
  minutes: number
}
export type MapDraft = {
  kind: 'map'
  destination: string
  provider: 'amap' | 'apple' | 'google' | 'system'
}
export type SMSDraft = { kind: 'sms'; to: string; body: string }
export type MailDraft = { kind: 'mail'; to: string; subject: string; body: string }
export type DeviceAction = CalendarDraft | MapDraft | SMSDraft | MailDraft
export const deviceNames = { calendar: '日历日程', map: '地图导航', sms: '短信草稿', mail: '邮件草稿' }

export function newAction(kind: DeviceAction['kind'], now = new Date()): DeviceAction {
  switch (kind) {
    case 'calendar':
      return { kind, title: '', date: nowLocal(now).slice(0, 10), time: '', location: '', minutes: 60 }
    case 'map':
      return {
        kind,
        destination: '',
        provider: /iPhone|iPad|iPod/i.test(globalThis.navigator?.userAgent || '') ? 'apple' : 'amap',
      }
    case 'mail':
      return { kind, to: '', subject: '', body: '' }
    case 'sms':
      return { kind, to: '', body: '' }
  }
}
const numbers = '零一二三四五六七八九'
function number(text: string) {
  if (/^[0-9]+$/.test(text)) return Number(text)
  const t = text.replaceAll('两', '二').replaceAll('〇', '零')
  if (t.includes('十')) {
    const [a, b] = t.split('十')
    return (a ? numbers.indexOf(a) : 1) * 10 + (b ? numbers.indexOf(b) : 0)
  }
  return numbers.indexOf(t)
}
const datePattern =
  /(?:(?:\d{4})[年./-])?\d{1,2}(?:月|[./-])\d{1,2}[日号]?|大后天|明天|明日|后天|今天|今日|昨天|(?:下个?|这个?|本)?(?:周|星期)[一二三四五六日天]/
const clockPattern =
  /(?:(凌晨|早上|上午|中午|下午|傍晚|晚上|晚间|今晚|明早|明晚)\s*)?([0-9]{1,2}|[零一二三四五六七八九十两]{1,3})(?:[:：]([0-9]{1,2})|[点時时](半|一刻|三刻|[0-9]{1,2}|[零一二三四五六七八九十]{1,3})?分?)/
export function actionDate(raw: string, now: Date): string {
  const found = datePattern.exec(raw)?.[0]
  if (!found && !/明早|明晚/.test(raw)) return ''
  const value = found ?? '明天'
  const parts = value.match(/^(?:(\d{4})[年./-])?(\d{1,2})(?:月|[./-])(\d{1,2})[日号]?$/)
  if (parts)
    return localStamp([parts[1] || now.getFullYear(), parts[2], parts[3]].join('-')).slice(0, 10)
  const rel = value.match(/(周|星期)([一二三四五六日天])/)
  const nowDay = (now.getDay() + 6) % 7
  let offset = 0
  if (rel) {
    offset = '一二三四五六日'.indexOf(rel[2].replace('天', '日')) - nowDay
    if (/^下/.test(value) || (!/^(本|这)/.test(value) && offset < 0)) offset += 7
  } else if (/明/.test(value)) offset = 1
  else if (value === '后天') offset = 2
  else if (value === '大后天') offset = 3
  else if (value === '昨天') offset = -1
  return nowLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)).slice(0, 10)
}

function calendar(text: string, now: Date): CalendarDraft {
  let date = ''
  try {
    date = actionDate(text, now)
  } catch {
    /* 无效日期留空，由用户指定。 */
  }
  const match = clockPattern.exec(text)
  let time = ''
  if (match) {
    let h = number(match[2])
    if (/下午|傍晚|晚上|晚间|今晚|明晚/.test(match[1]) && h < 12) h += 12
    if (/中午/.test(match[1]) && h > 0 && h < 6) h += 12
    if (/凌晨/.test(match[1]) && h === 12) h = 0
    const m = match[3] ?? match[4] ?? '0'
    const minutes = m === '半' ? 30 : m === '一刻' ? 15 : m === '三刻' ? 45 : number(m)
    if (h >= 0 && h < 24 && minutes >= 0 && minutes < 60)
      time = String(h).padStart(2, '0') + ':' + String(minutes).padStart(2, '0')
  }
  const duration = text.match(
    /(?:持续|时长|用时|开会时长)?\s*([0-9]{1,3}|[一二三四五六七八九十两]+)(?:个)?(小时|分钟)/,
  )
  const minutes = duration ? number(duration[1]) * (duration[2] === '小时' ? 60 : 1) : 60
  const location = text.match(/(?:地点|位置)[：:为在 ]*([^，。；,;\n]+)/)
  const title = text
    .replace(location?.[0] || '', '')
    .replace(duration?.[0] || '', '')
    .replace(match?.[0] || '', '')
    .replace(datePattern, '')
    .replace(
      /(?:帮我|请|记到日历|加到日历|在日历里?|[添增]加|创建|新建|安排|设个|设置|提醒我|提醒一下我|提醒|一个|一条|日程|日历|事件|待办)/g,
      ' ',
    )
    .replace(/^[ 约在把将个：:，,]+|[ ，,。；;]+$/g, '')
    .replace(/\s+/g, ' ')
  return {
    kind: 'calendar',
    date: date || (!datePattern.test(text) && /今天|今晚/.test(text) ? nowLocal(now).slice(0, 10) : ''),
    time,
    title,
    minutes,
    location: location?.[1].trim() || '',
  }
}

// 仅将用户明确要求的操作解析为草稿。接收方、目的地和时间都可在打开应用前重新编辑。
export function deviceAction(raw: string, now = new Date()): DeviceAction | undefined {
  const q = raw
    .trim()
    .replace(/^(?:(?:请你?|麻烦你?|可以|能不能|帮我|帮忙|替我|给我|我想|我要)\s*)+/, '')
  if (!q || /^(?:不要|别|不必|取消|如何|怎么|搜索|查找|查一下|教我|为什么|能否解释)/.test(q)) return
  const map = q.match(
    /^(?:(?:打开|用|使用)?(高德(?:地图)?|苹果地图|谷歌地图|Google Maps|地图)\s*)?(?:导航(?:去|到)?|带我去|路线规划到|怎么去|到哪去|去往|打开地图(?:(?:搜索|查找|去|到))?)[：:\s]*([^。！？?\n]*)/i,
  )
  if (map) {
    const chosen = newAction('map') as MapDraft
    const provider = map[1]?.startsWith('高德')
      ? 'amap'
      : map[1]?.startsWith('苹果')
        ? 'apple'
        : map[1] && /谷歌|google/i.test(map[1])
          ? 'google'
          : chosen.provider
    return { kind: 'map', provider, destination: map[2].trim() }
  }
  const msg = q.match(
    /^(?:(?:给|向|帮我给)\s*([^，,：:：\n]{1,120}?)\s*)?(?:发(?:送)?|起草|写|拟|草拟|编辑|准备)(?:一封|一条|个|封|条)?(短信|邮件|电子邮件|email)(?:草稿)?(?:给\s*([^\s，,：:；;\n]+))?[\s，,：:]*(.*)$/is,
  )
  if (msg) {
    const to = (msg[1] ?? msg[3] ?? '').trim()
    const rawBody = msg[4].replace(/^(?:内容是|内容为|告诉他|告诉她|说)[：:，,\s]*/, '')
    if (msg[2] === '短信') return { kind: 'sms', to, body: rawBody }
    const subject = rawBody.match(/^主题[为是：:\s]*([^，,；;\n]*)(?:[，,；;\n]+|$)/)
    return {
      kind: 'mail',
      to,
      subject: subject?.[1]?.trim() ?? '',
      body: rawBody.slice(subject?.[0].length || 0).replace(/^(?:正文|内容)[：:\s]*/, ''),
    }
  }
  if (
    /^(?:(?:添加|创建|新增|安排|新建|设置|设)(?:一条|一个|个)?(?:日程|日历|待办|提醒)|提醒我|在日历)/.test(
      q,
    ) ||
    /(?:加到日历|记到日历|加入日历)/.test(q) ||
    ((datePattern.test(q) || /明早|明晚|今晚/.test(q)) &&
      (/提醒我|开会|周会|参加会议|添加日程|安排(?:个|一场|一个)?(?:会议|面试|活动|约会)/.test(q) ||
        (/安排/.test(q) && /(?:点|时|\d[:：]\d)/.test(q))) &&
      !/[？?]|什么时候|如何|不要|不想|不用/.test(q))
  )
    return calendar(q, now)
}

export function validateAction(d: DeviceAction) {
  if (d.kind === 'calendar') {
    if (
      !d.title.trim() ||
      d.title.length > 150 ||
      d.location.length > 250 ||
      !d.date ||
      !d.time ||
      !Number.isInteger(d.minutes) ||
      d.minutes < 1 ||
      d.minutes > 1440
    )
      throw Error('请核对标题、日期、时间和时长。')
    calendarTime(d)
  } else if (d.kind === 'map') {
    if (!d.destination.trim() || d.destination.length > 250 || /[\r\n\x00]/.test(d.destination))
      throw Error('请填写目的地。')
  } else {
    if (d.kind === 'sms' && d.to && !/^\+?\d{3,20}$/.test(d.to.replace(/[\- ()]/g, '')))
      throw Error('请填写手机号码，或留空后在短信应用中选择联系人。')
    if (
      d.kind === 'mail' &&
      ((d.to && !/^[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}$/.test(d.to)) ||
        d.subject.length > 160 ||
        /[\r\n]/.test(d.subject))
    )
      throw Error('请核对邮箱和主题。')
    if (!d.body.trim() || d.body.length > 3000) throw Error('请填写正文，最多 3000 字。')
  }
}
export function calendarTime(d: CalendarDraft) {
  const start = new Date(localStamp(d.date + ' ' + d.time).replace(' ', 'T'))
  if (nowLocal(start).slice(0, 16) !== d.date + ' ' + d.time) throw Error('请指定有效的本地日期和时间。')
  return { start: start.getTime(), end: start.getTime() + d.minutes * 60000 }
}
const escapeField = (s: string) =>
  s
    .replaceAll('\\', '\\\\')
    .replace(/\r\n?|\n/g, '\\n')
    .replaceAll(',', '\\,')
    .replaceAll(';', '\\;')
function fold(line: string) {
  let out = '',
    size = 0
  for (const c of line) {
    const bytes = new TextEncoder().encode(c).length
    if (size + bytes > 75) {
      out += '\r\n '
      size = 1
    }
    out += c
    size += bytes
  }
  return out
}
export function createCalendar(d: CalendarDraft, now = new Date()) {
  validateAction(d)
  const { start, end } = calendarTime(d)
  const instant = (value: number) =>
    new Date(value)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z/, 'Z')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//mewPA//Personal Assistant//ZH',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID() + '@mewpa.local',
    'DTSTAMP:' + instant(now.getTime()),
    'DTSTART:' + instant(start),
    'DTEND:' + instant(end),
    'SUMMARY:' + escapeField(d.title),
    'LOCATION:' + escapeField(d.location),
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    'DESCRIPTION:' + escapeField(d.title),
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
export function draftLink(d: Exclude<DeviceAction, CalendarDraft>) {
  validateAction(d)
  const esc = encodeURIComponent
  if (d.kind === 'mail') return 'mailto:' + d.to + '?subject=' + esc(d.subject) + '&body=' + esc(d.body)
  if (d.kind === 'sms') return 'sms:' + d.to.replace(/[\- ()]/g, '') + '?body=' + esc(d.body)
  if (d.provider === 'apple') return 'https://maps.apple.com/?daddr=' + esc(d.destination) + '&dirflg=d'
  if (d.provider === 'system') return 'geo:0,0?q=' + esc(d.destination)
  if (d.provider === 'google')
    return (
      'https://www.google.com/maps/dir/?api=1&destination=' + esc(d.destination) + '&travelmode=driving'
    )
  return 'https://uri.amap.com/search?keyword=' + esc(d.destination) + '&src=mewPA&callnative=1'
}
