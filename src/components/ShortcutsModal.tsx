'use client'
import { useEffect, useState } from 'react'
import {
  AZERTY_SHORTCUTS,
  QWERTY_SHORTCUTS,
  detectKeyboardShortcuts,
  formatKeyLabel,
  saveStoredShortcuts,
  type ShortcutAction,
  type ShortcutMap,
  type ShortcutPreset,
} from '@/lib/shortcuts'
import { Modal } from './Controls'

type ShortcutsModalProps = {
  shortcutPreset: ShortcutPreset
  setShortcutPreset: (preset: ShortcutPreset) => void
  shortcuts: ShortcutMap
  setShortcuts: (shortcuts: ShortcutMap) => void
  onClose: () => void
}

export default function ShortcutsModal({
  shortcutPreset,
  setShortcutPreset,
  shortcuts,
  setShortcuts,
  onClose,
}: ShortcutsModalProps) {
  const [rebinding, setRebinding] = useState<ShortcutAction | null>(null)

  useEffect(() => {
    if (!rebinding) return
    const capture = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRebinding(null)
        return
      }
      if (
        ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab'].includes(e.key)
      ) {
        return
      }
      const next: ShortcutMap = {
        ...shortcuts,
        [rebinding]: {
          code: e.code,
          label: formatKeyLabel(e.code, e.key),
        },
      }
      setShortcuts(next)
      setShortcutPreset('custom')
      saveStoredShortcuts({ preset: 'custom', bindings: next })
      setRebinding(null)
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [rebinding, shortcuts, setShortcuts, setShortcutPreset])
  async function applyPreset(preset: Exclude<ShortcutPreset, 'custom'>) {
    setRebinding(null)
    if (preset === 'auto') {
      saveStoredShortcuts(null)
      setShortcutPreset('auto')
      setShortcuts(await detectKeyboardShortcuts())
      return
    }
    const bindings = preset === 'azerty' ? AZERTY_SHORTCUTS : QWERTY_SHORTCUTS
    setShortcutPreset(preset)
    setShortcuts(bindings)
    saveStoredShortcuts({ preset, bindings })
  }

  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <p className="muted">
        Shortcuts auto-detect your keyboard layout. Switch presets or
        click any key below to rebind. Arrow keys and Backspace always
        work too.
      </p>
      <div className="pills" style={{ marginBottom: 16 }}>
        <button
          className={
            'pill ' + (shortcutPreset === 'auto' ? 'active' : '')
          }
          onClick={() => applyPreset('auto')}
        >
          Auto-detect
        </button>
        <button
          className={
            'pill ' + (shortcutPreset === 'azerty' ? 'active' : '')
          }
          onClick={() => applyPreset('azerty')}
        >
          AZERTY (Q / S / D)
        </button>
        <button
          className={
            'pill ' + (shortcutPreset === 'qwerty' ? 'active' : '')
          }
          onClick={() => applyPreset('qwerty')}
        >
          QWERTY (A / S / D)
        </button>
      </div>
      <div className="shortcut-list">
        {(
          [
            ['left', 'Pick left', '←'],
            ['right', 'Pick right', '→'],
            ['tie', 'Tie (when enabled)', '↓'],
            ['undo', 'Undo last pick', '⌫'],
          ] as const
        ).map(([action, label, secondary]) => (
          <div key={action} className="shortcut-row">
            <span>
              <strong>{label}</strong>
              <small className="muted"> Also: {secondary}</small>
            </span>
            <button
              type="button"
              className={
                'btn compact ' +
                (rebinding === action ? 'primary' : 'secondary')
              }
              onClick={() =>
                setRebinding(rebinding === action ? null : action)
              }
            >
              {rebinding === action ? (
                'Press any key…'
              ) : (
                <kbd>{shortcuts[action].label}</kbd>
              )}
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
