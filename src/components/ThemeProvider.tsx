'use client'
import { createContext, useContext, useState, useEffect } from 'react'

const Theme = createContext({ dark: true, toggle: () => {} })
export const useTheme = () => useContext(Theme)
export default function ThemeProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [dark, setDark] = useState(true)
  useEffect(() => {
    const sync = () =>
      setDark(document.documentElement.classList.contains('dark'))
    sync()
    function storage(event: StorageEvent) {
      if (event.key === 'everyrank:theme') {
        document.documentElement.classList.toggle(
          'dark',
          event.newValue !== 'light',
        )
        sync()
      }
    }
    window.addEventListener('storage', storage)
    return () => window.removeEventListener('storage', storage)
  }, [])
  function toggle() {
    const next = document.documentElement.classList.toggle('dark')
    setDark(next)
    try {
      localStorage.setItem('everyrank:theme', next ? 'dark' : 'light')
    } catch {}
  }
  return <Theme.Provider value={{ dark, toggle }}>{children}</Theme.Provider>
}
