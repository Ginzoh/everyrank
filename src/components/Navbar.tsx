'use client'
import Link from 'next/link'
import { Compass, Moon, Plus, Sun } from 'lucide-react'
import { useTheme } from './ThemeProvider'

export default function Navbar() {
  const { dark, toggle } = useTheme()
  return (
    <header className="nav-shell">
      <nav className="wrap navbar" aria-label="Main navigation">
        <Link className="brand" href="/">
          <img src="/favicon.svg" width="32" height="32" alt="" />
          Every<span>Rank</span>
        </Link>
        <div className="nav-actions">
          <Link
            href="/"
            className="nav-explore"
            onClick={(e) => {
              if (location.pathname === '/') {
                e.preventDefault()
                window.dispatchEvent(new Event('everyrank:explore'))
                document.getElementById('explore')?.scrollIntoView()
              }
            }}
          >
            <Compass size={16} />
            Explore
          </Link>
          <Link href="/create" className="btn primary compact">
            <Plus size={16} />
            Create Ranker
          </Link>
          <button
            className="icon-btn theme-toggle"
            onClick={toggle}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </nav>
    </header>
  )
}
