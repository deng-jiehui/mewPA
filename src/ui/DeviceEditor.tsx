import { useState } from 'react'
import { CalendarPlus, MapPin, Mail, MessageSquare, Copy, ArrowUpRight, Download } from 'lucide-react'
import {
  type DeviceAction,
  calendarTime,
  createCalendar,
  draftLink,
  validateAction,
  deviceNames,
} from '../actions/device'
import { nativeDevice } from '../ledger/android-bridge'
import { errorMessage, Sheet, type Toast } from './kit'
import { saveDocument } from './saveDocument'

const symbols = { calendar: CalendarPlus, map: MapPin, sms: MessageSquare, mail: Mail }
function summary(d: DeviceAction) {
  switch (d.kind) {
    case 'calendar':
      return [d.title, d.date, d.time, d.location].filter(Boolean).join(' · ')
    case 'sms':
      return [d.to, d.body].filter(Boolean).join(' · ')
    case 'mail':
      return [d.to, d.subject || d.body].filter(Boolean).join(' · ')
    case 'map':
      return d.destination
  }
}

export function DraftCard({ draft, edit }: { draft: DeviceAction; edit: () => void }) {
  const Icon = symbols[draft.kind]
  return (
    <button type="button" className="draft-card" onClick={edit}>
      <span className="draft-symbol">
        <Icon size={21} />
      </span>
      <div>
        <b>{deviceNames[draft.kind]}</b>
        <p>{summary(draft) || '补充信息后继续'}</p>
        <small>核对与编辑</small>
      </div>
      <ArrowUpRight size={18} />
    </button>
  )
}

export function DeviceEditor({
  initial,
  close,
  toast,
}: {
  initial: DeviceAction
  close: () => void
  toast: Toast
}) {
  const [d, set] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const patch = (part: Partial<DeviceAction>) => {
    set((prev) => ({ ...prev, ...part }) as DeviceAction)
    setError('')
  }
  const native = nativeDevice.available
  const ios =
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const submitLabel = {
    calendar: native ? '打开系统日历' : '导出日历文件',
    sms: ios ? '复制正文并打开短信' : '打开短信草稿',
    mail: '打开邮件草稿',
    map: d.kind === 'map' && d.provider === 'amap' ? '在高德查找目的地' : '打开路线规划',
  }[d.kind]
  async function open(download = false) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      validateAction(d)
      if (d.kind === 'calendar' && (!native || download)) {
        await saveDocument('mewPA-' + d.date + '.ics', createCalendar(d), 'text/calendar')
        toast('请在日历应用中打开导出的文件，确认添加。')
      } else if (native) {
        await nativeDevice.openDraft(
          d.kind === 'calendar'
            ? { kind: d.kind, title: d.title, location: d.location, ...calendarTime(d) }
            : d.kind === 'sms'
              ? { ...d, to: d.to.replace(/[- ()]/g, '') }
              : { ...d },
        )
        toast(d.kind === 'map' ? '请在地图中确认路线。' : '请在系统应用中完成确认。')
      } else if (d.kind === 'map') {
        window.open(draftLink(d), '_blank', 'noopener,noreferrer')
        toast('请在地图中核对目的地。')
      } else if (d.kind === 'sms' && ios) {
        try {
          await navigator.clipboard.writeText(d.body)
        } catch {
          throw Error('请先长按复制短信正文，再点下方的「只打开短信」。')
        }
        window.location.href = 'sms:' + d.to.replace(/[- ()]/g, '')
        toast('已复制正文，请在短信应用内粘贴并核对。')
      } else if (d.kind !== 'calendar') {
        window.location.href = draftLink(d)
        toast('请在对应应用内检查草稿。')
      }
      close()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title={deviceNames[d.kind]} onClose={close}>
      <form
        className="device-fields"
        onSubmit={(e) => {
          e.preventDefault()
          void open()
        }}
      >
        {d.kind === 'calendar' && (
          <>
            <label className="form-line">
              日程标题
              <input
                value={d.title}
                maxLength={150}
                placeholder="例：项目周会"
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <div className="field-pair">
              <label className="form-line">
                日期
                <input type="date" value={d.date} onChange={(e) => patch({ date: e.target.value })} />
              </label>
              <label className="form-line">
                开始时间
                <input type="time" value={d.time} onChange={(e) => patch({ time: e.target.value })} />
              </label>
            </div>
            <label className="form-line">
              时长（分钟）
              <input
                type="number"
                min={1}
                max={1440}
                value={d.minutes || ''}
                onChange={(e) => patch({ minutes: Number(e.target.value) })}
              />
            </label>
            <label className="form-line">
              地点
              <input
                maxLength={250}
                value={d.location}
                placeholder="选填"
                onChange={(e) => patch({ location: e.target.value })}
              />
            </label>
            <p className="fine">
              {native
                ? '打开日历编辑页后请设置提醒并保存。'
                : '使用本地时间。打开 .ics 文件导入日历，文件含提前 10 分钟的提醒，实际提醒以系统设置为准。'}
            </p>
          </>
        )}
        {d.kind === 'map' && (
          <>
            <label className="form-line">
              目的地
              <input
                maxLength={250}
                value={d.destination}
                placeholder="城市和地点名称"
                onChange={(e) => patch({ destination: e.target.value })}
              />
            </label>
            <label className="form-line">
              地图应用
              <select
                value={d.provider}
                onChange={(e) => patch({ provider: e.target.value as typeof d.provider })}
              >
                <option value="amap">高德地图 · 搜索地点</option>
                {native ? (
                  <option value="system">手机地图 · 选择应用</option>
                ) : (
                  <option value="apple">Apple 地图 · 驾车路线</option>
                )}
                <option value="google">Google 地图 · 驾车路线</option>
              </select>
            </label>
            <p className="fine">只在点下按钮后把目的地交给地图，路线起点和导航由地图应用确认。</p>
          </>
        )}
        {(d.kind === 'mail' || d.kind === 'sms') && (
          <>
            <label className="form-line">
              {d.kind === 'sms' ? '收件号码' : '收件邮箱'}
              <input
                inputMode={d.kind === 'sms' ? 'tel' : 'email'}
                autoCapitalize="none"
                autoComplete="off"
                maxLength={254}
                placeholder="可在对应应用中选择联系人"
                value={d.to}
                onChange={(e) => patch({ to: e.target.value })}
              />
            </label>
            {d.kind === 'mail' && (
              <label className="form-line">
                主题
                <input
                  value={d.subject}
                  maxLength={160}
                  onChange={(e) => patch({ subject: e.target.value })}
                />
              </label>
            )}
            <label className="form-line">
              正文
              <textarea
                value={d.body}
                maxLength={3000}
                placeholder="在这里编辑草稿"
                onChange={(e) => patch({ body: e.target.value })}
              />
            </label>
            <p className="fine">只准备草稿，不会自动发送。部分应用不会填入正文，可先复制。</p>
            <button
              type="button"
              className="soft-btn"
              disabled={!d.body}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(d.body)
                  toast('已复制正文')
                } catch {
                  setError('请长按正文复制。')
                }
              }}
            >
              <Copy size={16} />
              复制正文
            </button>
          </>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {submitLabel}
          <ArrowUpRight size={17} />
        </button>
        {ios && d.kind === 'sms' && (
          <button
            type="button"
            className="line-link"
            onClick={() => {
              try {
                validateAction(d)
                window.location.href = 'sms:' + d.to.replace(/[- ()]/g, '')
              } catch (e) {
                setError(errorMessage(e))
              }
            }}
          >
            只打开短信
          </button>
        )}
        {native && d.kind === 'calendar' && (
          <button type="button" className="line-link" disabled={busy} onClick={() => void open(true)}>
            <Download size={16} />
            导出日历文件
          </button>
        )}
      </form>
    </Sheet>
  )
}
