'use client'
import { useMemo, type Dispatch, type SetStateAction } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import type { Item } from '@/lib/ui-model'

type LineupPickerProps = {
  items: Item[]
  subsetCount: number
  tags: string[]
  setTags: Dispatch<SetStateAction<string[]>>
  tagSearch: string
  setTagSearch: (search: string) => void
  tagsExpanded: boolean
  setTagsExpanded: Dispatch<SetStateAction<boolean>>
}

export default function LineupPicker({
  items,
  subsetCount,
  tags,
  setTags,
  tagSearch,
  setTagSearch,
  tagsExpanded,
  setTagsExpanded,
}: LineupPickerProps) {
  const { availableTags, tagCounts } = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) {
      for (const t of new Set(item.tags)) {
        counts.set(t, (counts.get(t) ?? 0) + 1)
      }
    }
    const sorted = [...counts.keys()].sort(
      (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
    )
    return { availableTags: sorted, tagCounts: counts }
  }, [items])
  const isLargeTagSet = availableTags.length > 14
  const normalizedTagSearch = tagSearch.trim().toLowerCase()
  const filteredTags = useMemo(() => {
    if (!normalizedTagSearch) return availableTags
    return availableTags.filter((t) =>
      t.toLowerCase().includes(normalizedTagSearch),
    )
  }, [availableTags, normalizedTagSearch])
  const displayedTags =
    !isLargeTagSet || tagsExpanded || normalizedTagSearch
      ? filteredTags
      : availableTags.slice(0, 10)
  const hiddenTagCount = availableTags.length - displayedTags.length
  const toggleTag = (t: string) =>
    setTags((prev) =>
      prev.includes(t) ? prev.filter((v) => v !== t) : [...prev, t],
    )
  if (!availableTags.length) return null

  return (
    <section className="panel lineup-panel stack">
      <div className="row spread lineup-head">
        <div>
          <h2>Choose your lineup</h2>
          {isLargeTagSet && (
            <small>
              Filter by any of {availableTags.length} tags, or rank all{' '}
              {items.length} items.
            </small>
          )}
        </div>
        <div className="row">
          <span className="badge">
            {subsetCount === items.length
              ? `${items.length} items`
              : `${subsetCount} / ${items.length} items`}
          </span>
          {tags.length > 0 && (
            <button
              className="text-btn"
              onClick={() => {
                setTags([])
                setTagSearch('')
              }}
            >
              Clear ({tags.length})
            </button>
          )}
        </div>
      </div>

      {isLargeTagSet && (
        <div className="lineup-toolbar">
          <button
            className={'pill ' + (!tags.length ? 'active' : '')}
            onClick={() => setTags([])}
          >
            All items
          </button>
          <label className="search lineup-search">
            <Search />
            <input
              aria-label="Filter tags"
              placeholder={`Search ${availableTags.length} tags…`}
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
            />
            {tagSearch && (
              <button
                type="button"
                className="tag-clear-btn"
                aria-label="Clear tag search"
                onClick={() => setTagSearch('')}
              >
                <X size={14} />
              </button>
            )}
          </label>
          <button
            className="btn secondary compact"
            aria-expanded={tagsExpanded}
            onClick={() => setTagsExpanded((v) => !v)}
          >
            {tagsExpanded ? (
              <>
                Collapse tags <ChevronUp size={15} />
              </>
            ) : (
              <>
                Browse all {availableTags.length} <ChevronDown size={15} />
              </>
            )}
          </button>
        </div>
      )}

      {isLargeTagSet && tags.length > 0 && (
        <div className="pills">
          {tags.map((t) => (
            <button
              key={'selected-' + t}
              aria-pressed={true}
              className="pill active"
              onClick={() => toggleTag(t)}
            >
              {t}
              <X size={13} />
            </button>
          ))}
        </div>
      )}

      <div
        className={
          isLargeTagSet && (tagsExpanded || normalizedTagSearch)
            ? 'tag-tray'
            : undefined
        }
      >
        <div className="pills">
          {!isLargeTagSet && (
            <button
              className={'pill ' + (!tags.length ? 'active' : '')}
              onClick={() => setTags([])}
            >
              All items
            </button>
          )}
          {displayedTags.map((t) => (
            <button
              key={t}
              aria-pressed={tags.includes(t)}
              className={'pill ' + (tags.includes(t) ? 'active' : '')}
              onClick={() => toggleTag(t)}
            >
              <span>{t}</span>
              <span className="pill-count">{tagCounts.get(t)}</span>
            </button>
          ))}
          {isLargeTagSet && !tagsExpanded && !normalizedTagSearch && hiddenTagCount > 0 && (
            <button
              className="pill pill-more"
              onClick={() => setTagsExpanded(true)}
            >
              +{hiddenTagCount} more
            </button>
          )}
        </div>
        {isLargeTagSet && normalizedTagSearch && displayedTags.length === 0 && (
          <p className="muted" style={{ fontSize: 13 }}>
            No tags match &ldquo;{tagSearch}&rdquo;.
          </p>
        )}
      </div>
    </section>
  )
}
