'use client'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Download, Music, Search } from 'lucide-react'
import type {
  ImporterCollection,
  ImportedItemDraft,
  ImporterPlugin,
} from '@/lib/importers/types'
import { api, errorMessage, itemKey, type Draft } from '@/lib/ui-model'
import { Modal } from './Controls'
import ItemAvatar from './ItemAvatar'
import MediaPreview, { AudioVolumeControl, stopPreview } from './MediaPreview'

const MAX_LIST_ITEMS = 500
const MAX_BATCH_ANIME = 150

type Provider = Pick<
  ImporterPlugin,
  | 'id'
  | 'name'
  | 'badge'
  | 'filters'
  | 'description'
  | 'searchPlaceholder'
  | 'supportsItemSearch'
>

type ThemeBatchMode = 'OP' | 'ED' | 'ALL'

interface BatchThemesResponse {
  items: ImportedItemDraft[]
  matchedAnimeCount: number
  missingAnimeCount: number
  source?: 'anisongdb' | 'jikan' | 'mixed'
  note?: string
}

export default function ApiImporterModal({
  existing,
  onImport,
  onClose,
}: {
  existing: Draft[]
  onImport: (items: Draft[]) => void
  onClose: () => void
}) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [providerId, setProviderId] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const abort = new AbortController()
    api<{ importers: Provider[] }>('/api/importers', { signal: abort.signal })
      .then(({ importers }) => {
        setProviders(importers)
        setProviderId(importers[0]?.id || '')
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorMessage(e))
      })
    return () => {
      abort.abort()
      stopPreview()
    }
  }, [])

  const provider = providers.find((p) => p.id === providerId)
  return (
    <Modal
      title="Import from API"
      onClose={() => {
        stopPreview()
        onClose()
      }}
    >
      <div className="pills">
        {providers.map((p) => (
          <button
            key={p.id}
            className={'pill ' + (p.id === providerId ? 'active' : '')}
            onClick={() => {
              stopPreview()
              setProviderId(p.id)
            }}
          >
            {p.badge}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {provider ? (
        <ProviderBrowser
          key={provider.id}
          provider={provider}
          existing={existing}
          onImport={(drafts) => {
            stopPreview()
            onImport(drafts)
          }}
        />
      ) : (
        !error && <p role="status">Loading providers…</p>
      )}
    </Modal>
  )
}

function ProviderBrowser({
  provider,
  existing,
  onImport,
}: {
  provider: Provider
  existing: Draft[]
  onImport: (items: Draft[]) => void
}) {
  const [query, setQuery] = useState('')
  const autoLoad = provider.id === 'pokeapi' || provider.id === 'games' || provider.id === 'game-worlds'
  const [term, setTerm] = useState<string | null>(autoLoad ? '' : null)
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (provider.filters ?? []).map((f) => [f.id, f.options[0].value]),
    ),
  )
  const [collection, setCollection] = useState<ImporterCollection | null>(null)
  const [collections, setCollections] = useState<ImporterCollection[]>([])
  const [items, setItems] = useState<ImportedItemDraft[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [selectedMap, setSelectedMap] = useState<
    Record<string, ImportedItemDraft>
  >({})
  const [quick, setQuick] = useState('')
  const [remoteItems, setRemoteItems] = useState<ImportedItemDraft[] | null>(
    null,
  )
  const [remoteSearching, setRemoteSearching] = useState(false)
  const [remoteError, setRemoteError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  // Secondary step for My AniList: batch-fetched Openings / Endings for selected anime
  const [themeMode, setThemeMode] = useState<ThemeBatchMode>('OP')
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchError, setBatchError] = useState('')
  const [batchThemes, setBatchThemes] = useState<BatchThemesResponse | null>(
    null,
  )
  const [themeQuick, setThemeQuick] = useState('')
  const [selectedThemes, setSelectedThemes] = useState<string[]>([])

  useEffect(() => {
    if (term === null) return
    const abort = new AbortController()
    const params = new URLSearchParams(filters)
    params.set(collection ? 'id' : 'q', collection?.id ?? term)
    const endpoint =
      '/api/importers/' +
      provider.id +
      '/' +
      (collection ? 'items' : 'search') +
      '?' +
      params
    setBusy(true)
    setError('')
    setSelected([])
    setSelectedMap({})
    setItems([])
    setRemoteItems(null)
    setRemoteSearching(false)
    setRemoteError('')
    setCollections([])
    setBatchThemes(null)
    setBatchError('')
    api<{ items?: ImportedItemDraft[]; collections?: ImporterCollection[] }>(
      endpoint,
      { signal: abort.signal },
    )
      .then((data) => {
        if (!abort.signal.aborted) {
          setItems(data.items ?? [])
          setCollections(data.collections ?? [])
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorMessage(e))
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false)
      })
    return () => abort.abort()
  }, [term, filters, collection, provider.id, attempt])

  useEffect(() => {
    if (!collection || !provider.supportsItemSearch) {
      setRemoteItems(null)
      setRemoteSearching(false)
      setRemoteError('')
      return
    }
    const q = quick.trim()
    if (q.length < 2) {
      setRemoteItems(null)
      setRemoteSearching(false)
      setRemoteError('')
      return
    }
    const abort = new AbortController()
    setRemoteSearching(true)
    setRemoteError('')
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(filters)
      params.set('id', collection.id)
      params.set('q', q)
      api<{ items?: ImportedItemDraft[] }>(
        '/api/importers/' + provider.id + '/items?' + params,
        { signal: abort.signal },
      )
        .then((data) => {
          if (!abort.signal.aborted) setRemoteItems(data.items ?? [])
        })
        .catch((e) => {
          if (!abort.signal.aborted) setRemoteError(errorMessage(e))
        })
        .finally(() => {
          if (!abort.signal.aborted) setRemoteSearching(false)
        })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      abort.abort()
    }
  }, [quick, collection, filters, provider.id, provider.supportsItemSearch])

  const taken = new Set(existing.map(itemKey))
  const remaining = Math.max(0, MAX_LIST_ITEMS - existing.length)
  const isUserLibrary = provider.id === 'anilist-user'

  const localVisible = items.filter((i) =>
    (i.title + ' ' + i.subtitle).toLowerCase().includes(quick.toLowerCase()),
  )
  const visible = (() => {
    if (!remoteItems) return localVisible
    const merged = new Map<string, ImportedItemDraft>()
    for (const item of remoteItems) merged.set(itemKey(item), item)
    for (const item of localVisible) {
      const k = itemKey(item)
      if (!merged.has(k)) merged.set(k, item)
    }
    return [...merged.values()]
  })()

  const selectedItems = selected
    .map((k) => selectedMap[k] ?? items.find((i) => itemKey(i) === k))
    .filter((i): i is ImportedItemDraft => Boolean(i))
  const directImportable = selectedItems.filter((i) => !taken.has(itemKey(i)))

  function toggleItemSelection(item: ImportedItemDraft, checked: boolean) {
    const key = itemKey(item)
    if (checked) {
      setSelected((prev) => prev.filter((v) => v !== key))
      setSelectedMap((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    } else {
      setSelected((prev) => (prev.includes(key) ? prev : [...prev, key]))
      setSelectedMap((prev) => ({ ...prev, [key]: item }))
    }
  }

  async function fetchBatchThemes() {
    const batchTargets = selectedItems
      .map((i) => ({
        anilistId: Number(i.sourceExternalId),
        title: i.title,
        imageUrl: i.imageUrl,
      }))
      .filter((a) => Number.isInteger(a.anilistId) && a.anilistId > 0)
      .slice(0, MAX_BATCH_ANIME)

    if (!batchTargets.length) return
    stopPreview()
    setBatchLoading(true)
    setBatchError('')
    try {
      const data = await api<BatchThemesResponse>(
        '/api/importers/anilist-themes/batch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            animes: batchTargets,
            themeType: themeMode,
          }),
        },
      )
      setBatchThemes(data)
      setThemeQuick('')
      // Pre-select all non-duplicate fetched themes up to remaining ranker capacity
      const initialSelection = data.items
        .map(itemKey)
        .filter((k) => !taken.has(k))
        .slice(0, remaining)
      setSelectedThemes(initialSelection)
    } catch (e) {
      setBatchError(errorMessage(e))
    } finally {
      setBatchLoading(false)
    }
  }

  // Render the batch-fetched Openings/Endings review step for My AniList
  if (isUserLibrary && batchThemes) {
    const visibleThemes = batchThemes.items.filter((i) =>
      (i.title + ' ' + i.subtitle)
        .toLowerCase()
        .includes(themeQuick.toLowerCase()),
    )
    const themeLabel =
      themeMode === 'OP'
        ? 'openings'
        : themeMode === 'ED'
          ? 'endings'
          : 'openings & endings'
    return (
      <div className="stack">
        <button
          className="text-btn"
          onClick={() => {
            stopPreview()
            setBatchThemes(null)
            setBatchError('')
          }}
        >
          <ArrowLeft />
          Back to anime selection
        </button>
        <div>
          <h3>
            Fetched {themeLabel} ({batchThemes.items.length})
          </h3>
          <p className="muted">
            Matched {batchThemes.matchedAnimeCount} of{' '}
            {batchThemes.matchedAnimeCount + batchThemes.missingAnimeCount}{' '}
            selected anime
            {batchThemes.source === 'jikan'
              ? ' via Jikan / MyAnimeList.'
              : ' via AnisongDB.'}
            {batchThemes.items.length > remaining &&
              ` Up to ${remaining} more items fit in this ranker.`}
          </p>
          {batchThemes.note && (
            <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {batchThemes.note}
            </p>
          )}
        </div>
        <input
          aria-label="Filter fetched themes"
          placeholder="Filter by song, anime, artist, OP1…"
          value={themeQuick}
          onChange={(e) => setThemeQuick(e.target.value)}
        />
        <div className="actions">
          <button
            className="btn secondary compact"
            onClick={() =>
              setSelectedThemes(
                Array.from(
                  new Set([
                    ...selectedThemes,
                    ...visibleThemes
                      .filter((i) => !taken.has(itemKey(i)))
                      .map(itemKey),
                  ]),
                ).slice(0, remaining),
              )
            }
          >
            Select all
          </button>
          <button
            className="text-btn"
            onClick={() => setSelectedThemes([])}
          >
            Clear
          </button>
          {batchThemes.items.some((i) => i.mediaType === 'audio' && i.mediaUrl) && (
            <AudioVolumeControl className="hud-volume" />
          )}
        </div>
        <div className="import-items">
          {visibleThemes.map((i) => {
            const key = itemKey(i)
            const checked = selectedThemes.includes(key)
            return (
              <div key={key} className="import-row">
                <label className="row grow">
                  <input
                    type="checkbox"
                    checked={checked || taken.has(key)}
                    disabled={
                      taken.has(key) ||
                      (!checked && selectedThemes.length >= remaining)
                    }
                    onChange={() =>
                      setSelectedThemes(
                        checked
                          ? selectedThemes.filter((v) => v !== key)
                          : [...selectedThemes, key],
                      )
                    }
                  />
                  <ItemAvatar title={i.title} src={i.imageUrl} />
                  <span>
                    <strong>{i.title}</strong>
                    <small>
                      {taken.has(key) ? 'Already added' : i.subtitle}
                    </small>
                  </span>
                </label>
                {i.mediaType === 'audio' && (
                  <MediaPreview url={i.mediaUrl} type="audio" />
                )}
              </div>
            )
          })}
        </div>
        {!visibleThemes.length && (
          <p className="muted">
            {batchThemes.items.length
              ? 'No matching themes.'
              : 'No themes were found for the selected anime.'}
          </p>
        )}
        <button
          className="btn primary"
          disabled={!selectedThemes.length}
          onClick={() =>
            onImport(
              batchThemes.items.filter((i) =>
                selectedThemes.includes(itemKey(i)),
              ),
            )
          }
        >
          <Download />
          Import {selectedThemes.length} themes
        </button>
      </div>
    )
  }

  return (
    <div className="stack">
      <p className="muted">{provider.description}</p>
      {!collection && (
        <form
          className="input-action"
          onSubmit={(e) => {
            e.preventDefault()
            setTerm(query.trim())
            setAttempt((v) => v + 1)
          }}
        >
          <input
            aria-label="Search collections"
            placeholder={provider.searchPlaceholder}
            maxLength={120}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn primary">
            <Search />
            Search
          </button>
        </form>
      )}
      <div className="actions">
        {provider.filters?.map((f) => (
          <label key={f.id}>
            {f.label}
            <select
              value={filters[f.id]}
              onChange={(e) =>
                setFilters({ ...filters, [f.id]: e.target.value })
              }
            >
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {collection && (
        <>
          <button
            className="text-btn"
            onClick={() => {
              stopPreview()
              setCollection(null)
              setQuick('')
              setBatchError('')
            }}
          >
            <ArrowLeft />
            Collections
          </button>
          <h3>{collection.title}</h3>
        </>
      )}
      {busy ? (
        <p role="status">Loading {collection ? 'items' : 'collections'}…</p>
      ) : error ? (
        <p role="alert">
          {error}{' '}
          <button className="text-btn" onClick={() => setAttempt((v) => v + 1)}>
            Retry
          </button>
        </p>
      ) : collection ? (
        <>
          <input
            aria-label="Filter imported items"
            placeholder={
              isUserLibrary
                ? 'Filter anime in this list…'
                : provider.supportsItemSearch
                  ? 'Search across all items in this wiki…'
                  : 'Filter items…'
            }
            value={quick}
            onChange={(e) => setQuick(e.target.value)}
          />
          {remoteSearching && (
            <p role="status" className="muted" style={{ fontSize: 12 }}>
              Searching full wiki for &ldquo;{quick.trim()}&rdquo;…
            </p>
          )}
          {remoteError && <p role="alert">{remoteError}</p>}
          <div className="actions">
            <button
              className="btn secondary compact"
              onClick={() => {
                const candidates = isUserLibrary
                  ? visible
                  : visible.filter((i) => !taken.has(itemKey(i)))
                const cap = isUserLibrary ? MAX_LIST_ITEMS : remaining
                const nextKeys = Array.from(
                  new Set([...selected, ...candidates.map(itemKey)]),
                ).slice(0, cap)
                const nextMap = { ...selectedMap }
                for (const item of candidates) {
                  const k = itemKey(item)
                  if (nextKeys.includes(k)) nextMap[k] = item
                }
                setSelected(nextKeys)
                setSelectedMap(nextMap)
              }}
            >
              Select all
            </button>
            <button
              className="text-btn"
              onClick={() => {
                setSelected([])
                setSelectedMap({})
              }}
            >
              Clear
            </button>
            {items.some((i) => i.mediaType === 'audio' && i.mediaUrl) && (
              <AudioVolumeControl className="hud-volume" />
            )}
            {isUserLibrary && selected.length > 0 && (
              <span className="muted" style={{ fontSize: 12 }}>
                {selected.length} selected
                {selected.length > MAX_BATCH_ANIME &&
                  ` (OP/ED batch uses first ${MAX_BATCH_ANIME})`}
              </span>
            )}
          </div>
          <div className="import-items">
            {visible.map((i) => {
              const key = itemKey(i)
              const checked = selected.includes(key)
              const disabled = isUserLibrary
                ? !checked && selected.length >= MAX_LIST_ITEMS
                : taken.has(key) || (!checked && selected.length >= remaining)
              return (
                <div key={key} className="import-row">
                  <label className="row grow">
                    <input
                      type="checkbox"
                      checked={isUserLibrary ? checked : checked || taken.has(key)}
                      disabled={disabled}
                      onChange={() => toggleItemSelection(i, checked)}
                    />
                    <ItemAvatar title={i.title} src={i.imageUrl} />
                    <span>
                      <strong>{i.title}</strong>
                      <small>
                        {!isUserLibrary && taken.has(key)
                          ? 'Already added'
                          : i.subtitle}
                      </small>
                    </span>
                  </label>
                  {i.mediaType === 'audio' && (
                    <MediaPreview url={i.mediaUrl} type="audio" />
                  )}
                </div>
              )
            })}
          </div>
          {!visible.length && <p className="muted">No matching items.</p>}
          {batchError && <p role="alert">{batchError}</p>}
          {isUserLibrary ? (
            <div className="stack">
              <div className="actions actions-end">
                <label>
                  Themes to fetch
                  <select
                    value={themeMode}
                    onChange={(e) =>
                      setThemeMode(e.target.value as ThemeBatchMode)
                    }
                    disabled={batchLoading}
                  >
                    <option value="OP">Openings (OP) only</option>
                    <option value="ED">Endings (ED) only</option>
                    <option value="ALL">Openings &amp; Endings</option>
                  </select>
                </label>
                <button
                  className="btn primary"
                  disabled={!selected.length || batchLoading}
                  onClick={fetchBatchThemes}
                >
                  <Music />
                  {batchLoading
                    ? `Fetching themes (${Math.min(selected.length, MAX_BATCH_ANIME)} anime)…`
                    : `Fetch OP/ED (${Math.min(selected.length, MAX_BATCH_ANIME)} anime)`}
                </button>
              </div>
              <button
                className="btn secondary"
                disabled={!directImportable.length || batchLoading}
                onClick={() => onImport(directImportable.slice(0, remaining))}
              >
                <Download />
                Import {Math.min(directImportable.length, remaining)} anime directly
              </button>
            </div>
          ) : (
            <button
              className="btn primary"
              disabled={!selectedItems.length}
              onClick={() => onImport(selectedItems)}
            >
              <Download />
              Import {selectedItems.length} items
            </button>
          )}
        </>
      ) : (
        <div className="import-items">
          {collections.map((c) => (
            <button
              className="import-row"
              key={c.id}
              onClick={() => setCollection(c)}
            >
              <ItemAvatar title={c.title} src={c.imageUrl} />
              <span className="grow">
                <strong>{c.title}</strong>
                <small>
                  {[
                    c.subtitle,
                    c.itemCountHint != null &&
                      c.itemCountHint + (isUserLibrary ? ' anime' : ' items'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <ArrowRight size={16} />
            </button>
          ))}
          {term !== null && !collections.length && (
            <p className="muted">No collections found.</p>
          )}
        </div>
      )}
    </div>
  )
}
