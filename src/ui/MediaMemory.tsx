import { useState } from 'react'
import { BookmarkPlus, CheckCircle2, Image as Photo, FileText, Mic } from 'lucide-react'
import { canKeep, confirmMedia, mediaDraft, mediaNames, thumbnail } from '../core/mediaMemory'
import { Sheet, type Screen } from './kit'
import type { Turn } from '../core/state'

export function MediaMemory({
  v,
  turn,
  change,
  toast,
  open,
}: { turn: Turn; open: () => void } & Screen) {
  const [review, setReview] = useState(false)
  const [text, setText] = useState('')
  const [keepImage, setKeepImage] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!v.settings.memory || !canKeep(turn) || !turn.modality) return null
  const saved = v.memories.find((m) => m.sourceTurn === turn.id && m.media && !m.ended)
  if (saved)
    return (
      <button className="media-saved" onClick={open}>
        <CheckCircle2 size={16} />
        已加入记忆 · 查看
      </button>
    )
  const name = mediaNames[turn.modality]
  const image = turn.modality === 'image' && !!turn.pictures?.length
  const voice = turn.modality === 'voice'
  const max = voice ? 3000 : 320
  const Icon = image ? Photo : voice ? Mic : FileText
  async function save() {
    if (saving || !text.trim()) return
    setSaving(true)
    setError('')
    try {
      const thumbs = image && keepImage ? await Promise.all(turn.pictures!.map(thumbnail)) : []
      if (
        await change((state) => {
          confirmMedia(state, turn, text, thumbs)
        })
      ) {
        setReview(false)
        toast('已保存到本机记忆')
      }
    } catch {
      setError('缩略图生成失败，请取消保留缩略图后重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="keep-media"
        onClick={() => {
          setText(mediaDraft(turn))
          setKeepImage(true)
          setReview(true)
          setError('')
        }}
      >
        <BookmarkPlus size={17} />
        记住{name}
      </button>
      {review && (
        <Sheet
          title={'保存' + name + '记忆'}
          onClose={() => {
            if (!saving) setReview(false)
          }}
        >
          <div className="media-review">
            <p className="fine">
              <Icon size={17} />
              {image
                ? '保留核对后的摘要和所选缩略图，原图不会写入记忆。'
                : voice
                  ? '只保留你确认的转写文字，不保存录音。'
                  : '只保留你确认的文字摘要，不保存文件原件。'}
            </p>
            {image && (
              <>
                <div className="memo-gallery">
                  {turn.pictures!.map((pic, i) => (
                    <img key={i} src={pic} alt={'缩略图预览 ' + (i + 1)} />
                  ))}
                </div>
                <label className="memo-checkbox">
                  <input
                    type="checkbox"
                    checked={keepImage}
                    disabled={saving}
                    onChange={(e) => setKeepImage(e.target.checked)}
                  />
                  同时保留图片缩略图
                </label>
              </>
            )}
            <label className="form-line">
              {voice ? '语音转写' : '记忆摘要'}
              <textarea
                rows={5}
                value={text}
                maxLength={max}
                onChange={(e) => setText(e.target.value)}
                disabled={saving}
              />
            </label>
            <small className="memo-counter">
              {text.length} / {max}
            </small>
            <p className="fine">
              请移除敏感信息。保存后可在「记忆」中查找、编辑或遗忘。缩略图仅在本机显示。
            </p>
            {error && (
              <p role="alert" className="notice">
                {error}
              </p>
            )}
            <button
              type="button"
              className="primary"
              disabled={saving || !text.trim()}
              onClick={() => void save()}
            >
              {saving ? '正在保存…' : '确认保存到记忆'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}
