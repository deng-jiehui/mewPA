import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, X, type LucideIcon } from 'lucide-react'
import type { Vault } from '../core/state'

export type Change = (mutate: (v: Vault) => void) => Promise<boolean>
export type Toast = (s: string) => void
export interface Screen {
  v: Vault
  change: Change
  toast: Toast
}
export type Page = 'chat' | 'web' | 'ledger' | 'memory'
export function when(n: number) {
  return new Date(n).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
}
export function IconButton({
  icon: Icon,
  label,
  onClick,
  selected,
  disabled,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  selected?: boolean
  disabled?: boolean
}) {
  return (
    <button
      className={'icon-btn' + (selected ? ' on' : '')}
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={21} />
    </button>
  )
}
export function Header({
  title,
  close,
  children,
}: {
  title: string
  close?: () => void
  children?: ReactNode
}) {
  return (
    <header className="bar">
      {close && <IconButton label="返回" icon={ArrowLeft} onClick={close} />}
      <h1>{title}</h1>
      {children}
    </header>
  )
}
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [feedback, setFeedback] = useState('')
  const latest = useRef(onClose)
  latest.current = onClose
  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    const notify = (e: Event) => setFeedback((e as CustomEvent<string>).detail)
    window.addEventListener('mew-toast', notify)
    const dismiss = (e: Event) => {
      if (!e.defaultPrevented) {
        e.preventDefault()
        latest.current()
      }
    }
    node.addEventListener('cancel', dismiss)
    window.addEventListener('mew-back', dismiss)
    return () => {
      node.removeEventListener('cancel', dismiss)
      window.removeEventListener('mew-back', dismiss)
      window.removeEventListener('mew-toast', notify)
      node.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="sheet-box">
        <div className="sheet-head">
          <h2>{title}</h2>
          <IconButton label="关闭" icon={X} onClick={onClose} />
        </div>
        {feedback && (
          <div className="notice" role="status">
            {feedback}
          </div>
        )}
        {children}
      </div>
    </dialog>
  )
}
export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      className="switch-row"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="switch-dot">{checked && <Check size={13} />}</span>
    </button>
  )
}
export function Empty({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon
  title: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <span>
        <Icon size={29} strokeWidth={1.6} />
      </span>
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  )
}
export const errorMessage = (error: unknown) =>
  error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
    ? error.message.slice(0, 120)
    : '操作没有完成，请检查可用空间或连接'
