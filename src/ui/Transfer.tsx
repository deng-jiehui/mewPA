import { useRef, useState } from 'react'
import { ArrowDownToLine, FileUp } from 'lucide-react'
import { applyPack, pack, previewPack, type ImportPlan } from '../core/portable'
import { habits, topics } from '../core/routines'
import { Sheet, errorMessage, type Screen } from './kit'
import { saveDocument } from './saveDocument'

export function Transfer({ v, change, toast }: Screen) {
  const input = useRef<HTMLInputElement>(null)
  const [plan, setPlan] = useState<ImportPlan>()
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  async function load(file?: File) {
    if (!file) return
    try {
      if (file.size > 4000000) throw Error('请选择不超过 4 MB 的记忆包')
      setPlan(previewPack(v, await file.text()))
    } catch (error) {
      toast(errorMessage(error))
    }
  }
  async function download() {
    try {
      setBusy(true)
      await saveDocument('mewPA-memory-' + Date.now() + '.json', pack(v), 'application/json')
      setSaving(false)
    } catch (error) {
      setSaving(false)
      toast(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button className="line-link" onClick={() => setSaving(true)}>
        导出记忆与习惯
        <ArrowDownToLine size={17} />
      </button>
      <input
        type="file"
        accept="application/json,.json"
        ref={input}
        hidden
        aria-label="导入记忆包文件"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          void load(file)
        }}
      />
      <button className="line-link" onClick={() => input.current?.click()}>
        从记忆包导入
        <FileUp size={17} />
      </button>
      {saving && (
        <Sheet
          title="保存到本机文件"
          onClose={() => {
            if (!busy) setSaving(false)
          }}
        >
          <p>导出当前有效记忆和正在使用的习惯。记忆包为明文文件，请妥善保管。</p>
          <p className="fine">不包含月簿、对话、历史版本、模型设置或密钥。账本请到月簿单独备份。</p>
          <button className="primary" disabled={busy} onClick={download}>
            确认导出
          </button>
        </Sheet>
      )}
      {plan && (
        <Sheet title="导入预览" onClose={() => setPlan(undefined)}>
          <p>
            新增 {plan.items.length} 条记忆、{plan.routines.length} 个试用习惯。
          </p>
          <p className="fine">
            已跳过 {plan.skipped} 项重复、冲突、过期或已关闭功能的数据。只导入你信任的文件。
          </p>
          {plan.items.map((n, i) => (
            <div key={i} className="note-body">
              · {n.text}
            </div>
          ))}
          {plan.routines.map((r) => (
            <div key={r.topic + r.rule} className="note-body">
              {topics[r.topic]} · {habits[r.rule].label}
            </div>
          ))}
          <button
            className="primary"
            disabled={!(plan.items.length + plan.routines.length)}
            onClick={async () => {
              setPlan(undefined)
              if (await change((s) => applyPack(s, plan))) toast('导入完成，已有条目未覆盖')
            }}
          >
            确认合并
          </button>
        </Sheet>
      )}
    </>
  )
}
