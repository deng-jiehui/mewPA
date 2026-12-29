import { memo, useState } from 'react'
import { ChartNoAxesColumn, EyeOff } from 'lucide-react'

type Daily = Record<number, number>
export function spendDays(month: string, daily: Daily) {
  const [year, number] = month.split('-').map(Number)
  const length = new Date(year, number, 0).getDate()
  const values = Array.from({ length }, (_, i) => daily[i + 1] || 0)
  const max = Math.max(1, ...values)
  return values.map((amount, i) => ({ day: i + 1, amount, proportion: amount / max }))
}

export const MonthChart = memo(function MonthChart({
  month,
  daily,
  hidden,
}: {
  month: string
  daily: Daily
  hidden: boolean
}) {
  const days = spendDays(month, daily)
  const [selected, setSelected] = useState<number>()
  const last = days
    .slice()
    .reverse()
    .find((d) => d.amount > 0)
  if (hidden || !last)
    return (
      <div className="ml-quiet" role="status">
        {hidden ? <EyeOff size={18} /> : <ChartNoAxesColumn size={21} />}
        {hidden ? '金额与走势已隐藏' : '本月暂无已确认的消费'}
      </div>
    )
  const focus = days[(selected ?? last.day) - 1] || last
  const cents = (focus.amount / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return (
    <figure className="ml-trend" aria-label="每日消费金额">
      <figcaption aria-live="polite">
        <span>每日消费</span>{' '}
        <strong>
          {focus.day} 日 · ¥{cents}
        </strong>{' '}
        <small>滑动查看</small>
      </figcaption>
      <div className="ml-plot">
        <div className="ml-columns" aria-hidden>
          {days.map((d) => (
            <div key={d.day} className={'ml-day' + (d.day === focus.day ? ' chosen' : '')}>
              {d.amount > 0 && <i style={{ height: d.proportion * 100 + '%' }} />}
            </div>
          ))}
        </div>
        <input
          aria-label="选择消费日期"
          aria-valuetext={focus.day + '日消费 ' + cents + ' 元'}
          type="range"
          min={1}
          max={days.length}
          step={1}
          value={focus.day}
          onChange={(e) => setSelected(Number(e.target.value))}
        />
      </div>
      <div className="ml-axis" aria-hidden>
        <span>1 日</span>
        <span>8 日</span>
        <span>15 日</span>
        <span>22 日</span>
        <span>{days.length} 日</span>
      </div>
    </figure>
  )
})

export const CategoryBars = memo(function CategoryBars({
  totals,
  colors,
  hidden,
}: {
  totals: { category: string; amount: number }[]
  colors: string[]
  hidden: boolean
}) {
  const max = Math.max(0, ...totals.map((t) => t.amount))
  if (hidden || !max) return null
  return (
    <div className="ml-spectrum" aria-label="分类消费对比" role="img">
      {totals.map((t, i) => (
        <div
          key={t.category}
          style={{ height: (t.amount / max) * 100 + '%', color: colors[i % colors.length] }}
        />
      ))}
    </div>
  )
})
