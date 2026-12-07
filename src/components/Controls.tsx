'use client'
import { useEffect, useRef, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'

export function CopyButton({
  value,
  children = 'Copy Share Link',
}: {
  value: string
  children?: React.ReactNode
}) {
  const [status, setStatus] = useState('')
  const full = () => (value.startsWith('/') ? location.origin + value : value)
  async function copy() {
    try {
      await navigator.clipboard.writeText(full())
      setStatus('Copied')
    } catch {
      setStatus('Select to copy')
    }
  }
  return (
    <>
      <button type="button" className="btn secondary compact" onClick={copy}>
        {status === 'Copied' ? <Check /> : <Copy />}
        {status || children}
      </button>
      {status === 'Select to copy' && (
        <textarea
          aria-label="Text to copy"
          readOnly
          value={full()}
          onFocus={(e) => e.target.select()}
          autoFocus
        />
      )}
    </>
  )
}
export function Modal({
  title,
  onClose,
  className,
  children,
}: {
  title: string
  onClose: () => void
  className?: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'modal' + (className ? ' ' + className : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="section-head">
        <h2>{title}</h2>
        <button
          className="icon-btn"
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
