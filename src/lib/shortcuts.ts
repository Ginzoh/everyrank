export type ShortcutAction = 'left' | 'right' | 'tie' | 'undo'

export interface KeyBinding {
  code: string
  label: string
}

export type ShortcutMap = Record<ShortcutAction, KeyBinding>

export type ShortcutPreset = 'auto' | 'qwerty' | 'azerty' | 'custom'

export interface StoredShortcuts {
  preset: ShortcutPreset
  bindings: ShortcutMap
}

const STORAGE_KEY = 'everyrank:shortcuts'

export const QWERTY_SHORTCUTS: ShortcutMap = {
  left: { code: 'KeyA', label: 'A' },
  right: { code: 'KeyD', label: 'D' },
  tie: { code: 'KeyS', label: 'S' },
  undo: { code: 'KeyZ', label: 'Z' },
}

export const AZERTY_SHORTCUTS: ShortcutMap = {
  left: { code: 'KeyA', label: 'Q' },
  right: { code: 'KeyD', label: 'D' },
  tie: { code: 'KeyS', label: 'S' },
  undo: { code: 'KeyW', label: 'Z' },
}

export function formatKeyLabel(code: string, key?: string): string {
  if (key && key.length === 1 && key.trim()) return key.toUpperCase()
  const specials: Record<string, string> = {
    Space: 'Space',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Backspace: '⌫',
    Enter: '↵',
    Tab: 'Tab',
  }
  if (specials[code]) return specials[code]
  if (code.startsWith('Key')) return code.slice(3).toUpperCase()
  if (code.startsWith('Digit')) return code.slice(5)
  return key ? key.toUpperCase() : code
}

function fallbackByLocale(): ShortcutMap {
  if (typeof navigator === 'undefined') return QWERTY_SHORTCUTS
  const locales = [
    ...(navigator.languages ?? []),
    navigator.language ?? '',
  ].map((l) => l.toLowerCase())
  const primary = locales[0] ?? ''
  // French (France/Belgium) uses AZERTY; French Canada (fr-ca) uses QWERTY.
  if (
    primary === 'fr' ||
    primary.startsWith('fr-fr') ||
    primary.startsWith('fr-be')
  ) {
    return AZERTY_SHORTCUTS
  }
  if (primary === 'de' || primary.startsWith('de-')) {
    return {
      left: { code: 'KeyA', label: 'A' },
      right: { code: 'KeyD', label: 'D' },
      tie: { code: 'KeyS', label: 'S' },
      undo: { code: 'KeyY', label: 'Z' },
    }
  }
  return QWERTY_SHORTCUTS
}

interface NavigatorKeyboard {
  getLayoutMap?: () => Promise<Map<string, string>>
}

export async function detectKeyboardShortcuts(): Promise<ShortcutMap> {
  if (typeof navigator === 'undefined') return QWERTY_SHORTCUTS
  const kb = (navigator as Navigator & { keyboard?: NavigatorKeyboard })
    .keyboard
  if (kb?.getLayoutMap) {
    try {
      const map = await kb.getLayoutMap()
      const leftChar = map.get('KeyA')
      const rightChar = map.get('KeyD')
      const tieChar = map.get('KeyS')

      // Find which physical key produces 'z' so Undo naturally matches Ctrl+Z muscle memory.
      let undoCode = 'KeyZ'
      let undoLabel = formatKeyLabel('KeyZ', map.get('KeyZ'))
      for (const candidate of ['KeyZ', 'KeyW', 'KeyY']) {
        if (map.get(candidate)?.toLowerCase() === 'z') {
          undoCode = candidate
          undoLabel = 'Z'
          break
        }
      }

      if (leftChar && rightChar && tieChar) {
        return {
          left: { code: 'KeyA', label: formatKeyLabel('KeyA', leftChar) },
          right: { code: 'KeyD', label: formatKeyLabel('KeyD', rightChar) },
          tie: { code: 'KeyS', label: formatKeyLabel('KeyS', tieChar) },
          undo: { code: undoCode, label: undoLabel },
        }
      }
    } catch {
      // Fall back to locale detection if Keyboard API is restricted
    }
  }
  return fallbackByLocale()
}

export function loadStoredShortcuts(): StoredShortcuts | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredShortcuts>
    if (
      !parsed.preset ||
      !parsed.bindings?.left?.code ||
      !parsed.bindings?.right?.code ||
      !parsed.bindings?.tie?.code ||
      !parsed.bindings?.undo?.code
    ) {
      return null
    }
    return parsed as StoredShortcuts
  } catch {
    return null
  }
}

export function saveStoredShortcuts(value: StoredShortcuts | null): void {
  if (typeof window === 'undefined') return
  try {
    if (!value) {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
    }
  } catch {
    // Ignore storage quota errors
  }
}
