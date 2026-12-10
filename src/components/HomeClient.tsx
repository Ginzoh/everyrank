'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Compass,
  Film,
  Gamepad2,
  Grid2X2,
  Layers3,
  LayoutDashboard,
  ListOrdered,
  Music2,
  Pencil,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trophy,
  Tv,
} from 'lucide-react'
import type { PublicListsPage } from '@/lib/list-data'
import { api, categories, categoryLabels, type ListSummary } from '@/lib/ui-model'
import {
  createdLists,
  recentResults,
  type CreatedList,
  type RecentResult,
} from '@/lib/local-storage'
import ItemAvatar from './ItemAvatar'
import { CopyButton } from './Controls'

const icons = {
  anime: Sparkles,
  games: Gamepad2,
  music: Music2,
  movies: Film,
  tv: Tv,
  custom: Layers3,
}
function ListCard({ list }: { list: ListSummary }) {
  const Icon = icons[list.category]
  return (
    <Link href={'/r/' + list.slug} className={'list-card cat-' + list.category}>
      <div className="list-art">
        {list.coverImage ? (
          <ItemAvatar src={list.coverImage} title={list.title} />
        ) : (
          <div className="collage">
            {list.thumbnails.map((i, n) => (
              <ItemAvatar key={n} title={i.title} src={i.imageUrl} />
            ))}
          </div>
        )}
        <span className="category">
          <Icon size={13} />
          {categoryLabels[list.category]}
        </span>
      </div>
      <div className="list-body">
        <h3>{list.title}</h3>
        <p>{list.description}</p>
        <div className="list-foot">
          <small>
            <Layers3 />
            {list.itemCount} items
          </small>
          <small>
            <Play />
            {list.playsCount.toLocaleString()} plays
          </small>
          <span className="rank-link">
            Rank now <ArrowUpRight size={14} />
          </span>
        </div>
      </div>
    </Link>
  )
}
type ExploreFilters = {
  category: 'all' | ListSummary['category']
  query: string
  sort: 'popular' | 'recent'
}

const defaultFilters: ExploreFilters = { category: 'all', query: '', sort: 'popular' }

export default function HomeClient({ initialPage }: { initialPage: PublicListsPage }) {
  const [filters, setFilters] = useState(defaultFilters)
  const { category, query, sort } = filters
  const [results, setResults] = useState(initialPage)
  const { lists, total, page, hasMore } = results
  const [status, setStatus] = useState<'idle' | 'searching' | 'loading-more' | 'search-error' | 'load-error'>('idle')
  const activeRequest = useRef<AbortController | null>(null)
  const [studio, setStudio] = useState(false)
  const [owned, setOwned] = useState<CreatedList[]>([])
  const [recent, setRecent] = useState<RecentResult[]>([])
  useEffect(() => {
    const sync = () => {
      setOwned(createdLists())
      setRecent(recentResults())
    }
    const explore = () => setStudio(false)
    sync()
    window.addEventListener('everyrank:explore', explore)
    window.addEventListener('pageshow', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('everyrank:explore', explore)
      window.removeEventListener('pageshow', sync)
      window.removeEventListener('storage', sync)
      activeRequest.current?.abort()
    }
  }, [])
  function browse(nextFilters: ExploreFilters, nextPage = 1, debounceMs = 0) {
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    const { signal } = controller
    const append = nextPage > 1
    setStatus(append ? 'loading-more' : 'searching')

    async function fetchPage() {
      const params = new URLSearchParams({
        page: String(nextPage),
        limit: String(initialPage.pageSize),
        sort: nextFilters.sort,
      })
      if (nextFilters.category !== 'all') params.set('category', nextFilters.category)
      if (nextFilters.query.trim()) params.set('q', nextFilters.query.trim())

      try {
        const next = await api<PublicListsPage>(`/api/lists?${params}`, { signal })
        if (signal.aborted) return
        setResults((current) => {
          if (!append) return next
          const combined = new Map(current.lists.map((list) => [list.id, list]))
          for (const list of next.lists) combined.set(list.id, list)
          return { ...next, lists: Array.from(combined.values()) }
        })
        setStatus('idle')
      } catch {
        if (!signal.aborted) setStatus(append ? 'load-error' : 'search-error')
      }
    }

    if (debounceMs) {
      const timer = window.setTimeout(fetchPage, debounceMs)
      signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    } else {
      void fetchPage()
    }
  }

  function updateFilters(nextFilters: ExploreFilters, debounceMs = 0) {
    setFilters(nextFilters)
    browse(nextFilters, 1, debounceMs)
  }
  return (
    <div className="wrap home">
      <section className="hero">
        <div className="hero-art" aria-hidden="true" />
        <div className="hero-copy">
          <div className="eyebrow">
            <Swords size={16} />
            Head-to-head ranking
          </div>
          <h1>
            Rank anything
            <br />
            from <em>#1</em> to <em>#N.</em>
          </h1>
          <p>
            In the fewest clicks possible. Import anime, music, or games, pick
            favorites with Ford-Johnson comparisons, and share your ranking
            instantly.
          </p>
          <div className="actions">
            <Link className="btn primary" href="/create">
              <Plus />
              Create a Ranker
            </Link>
            <a
              className="btn hero-secondary"
              href="#explore"
              onClick={() => setStudio(false)}
            >
              Explore Lists <ArrowDown />
            </a>
          </div>
        </div>
      </section>
      <div className="discovery-nav" id="explore">
        <button
          className={!studio ? 'selected' : ''}
          aria-pressed={!studio}
          onClick={() => setStudio(false)}
        >
          <Compass />
          Explore
        </button>
        <button
          className={studio ? 'selected' : ''}
          aria-pressed={studio}
          onClick={() => setStudio(true)}
        >
          <LayoutDashboard />
          My Studio
        </button>
      </div>
      {studio ? (
        <section className="stack">
          <div>
            <h2>My Studio</h2>
            <p className="muted">
              Your rankers and completed rankings on this browser.
            </p>
          </div>
          <h3>Created lists</h3>
          {owned.length ? (
            owned.map((l) => (
              <div className="panel row spread" key={l.slug}>
                <Link href={'/r/' + l.slug}>
                  <strong>{l.title}</strong>
                </Link>
                <div className="actions">
                  <Link
                    className="btn secondary compact"
                    href={'/edit/' + l.slug}
                  >
                    <Pencil />
                    Edit
                  </Link>
                  <CopyButton value={'/r/' + l.slug} />
                </div>
              </div>
            ))
          ) : (
            <div className="empty">
              <Layers3 />
              <h3>Create your first ranker</h3>
              <p>Import anime, music, or games, or add your own items.</p>
              <Link className="btn primary" href="/create">
                Create a Ranker <Plus />
              </Link>
            </div>
          )}
          <h3>Recent rankings</h3>
          {recent.length ? (
            recent.map((r) => (
              <Link
                className="panel row spread"
                key={r.key}
                href={
                  r.id
                    ? '/result/' + r.id
                    : '/r/' + r.slug + '?recent=' + encodeURIComponent(r.key)
                }
              >
                <span className="row">
                  <Trophy />
                  {r.title}
                </span>
                <ArrowRight />
              </Link>
            ))
          ) : (
            <p className="muted">Finish a ranking to see it here.</p>
          )}
        </section>
      ) : (
        <section>
          <div className="section-head explore-head">
            <div>
              <h2>Explore rankers</h2>
              <p className="muted">
                Discover community lists across anime, music, games, and more.
              </p>
            </div>
            <div className="sort-field">
              <SlidersHorizontal size={15} />
              <select
                aria-label="Sort lists"
                value={sort}
                onChange={(e) => updateFilters({ ...filters, sort: e.target.value === 'recent' ? 'recent' : 'popular' })}
              >
                <option value="popular">Most Popular</option>
                <option value="recent">Newest</option>
              </select>
            </div>
          </div>
          <div className="filters">
            <div className="pills">
              {(['all', ...categories] as const).map((cat) => {
                const Icon = cat === 'all' ? Grid2X2 : icons[cat]
                return (
                  <button
                    key={cat}
                    aria-pressed={category === cat}
                    onClick={() => {
                      if (category !== cat) updateFilters({ ...filters, category: cat })
                    }}
                    className={'pill ' + (category === cat ? 'active' : '')}
                  >
                    <Icon />
                    {cat === 'all' ? 'All' : categoryLabels[cat]}
                  </button>
                )
              })}
            </div>
            <label className="search">
              <Search />
              <input
                placeholder="Search rankers…"
                aria-label="Search rankers"
                value={query}
                maxLength={120}
                onChange={(e) => updateFilters({ ...filters, query: e.target.value }, 250)}
              />
            </label>
          </div>
          {status === 'searching' && <p className="muted explore-status" role="status">Searching…</p>}
          {status === 'search-error' ? (
            <div className="empty">
              <p role="status">Could not load rankers.</p>
              <button className="btn secondary" onClick={() => browse(filters)}>Try again</button>
            </div>
          ) : (
            <div aria-busy={status === 'searching' || status === 'loading-more'}>
              <div className="card-grid">
                {lists.map((list) => <ListCard key={list.id} list={list} />)}
              </div>
              {status !== 'searching' && (
                lists.length === 0 ? (
                  <div className="empty">
                    <ListOrdered />
                    <h3>No matching rankers</h3>
                    <button className="btn secondary" onClick={() => updateFilters(defaultFilters)}>
                      Reset filters
                    </button>
                  </div>
                ) : (hasMore || page > 1) && (
                  <div className="load-more-bar">
                    <small className="muted" role="status">Showing {lists.length} of {total}</small>
                    {status === 'load-error' && <p className="muted" role="status">Could not load more rankers. Try again.</p>}
                    {hasMore && (
                      <button
                        className="btn secondary"
                        disabled={status === 'loading-more'}
                        onClick={() => browse(filters, page + 1)}
                      >
                        {status === 'loading-more' ? 'Loading…' : 'Load more rankers'}
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
