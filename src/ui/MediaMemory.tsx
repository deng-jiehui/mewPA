import { useState } from 'react'
import { BookmarkPlus, CheckCircle2 } from 'lucide-react'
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
      setError('缩略图生成失败')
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
