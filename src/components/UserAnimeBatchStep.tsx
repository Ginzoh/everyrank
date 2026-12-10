'use client'
import { useState } from 'react'
import { ArrowLeft, Download } from 'lucide-react'
import type { ImportedItemDraft } from '@/lib/importers/types'
import { itemKey, type Draft } from '@/lib/ui-model'
import ItemAvatar from './ItemAvatar'
import MediaPreview, { AudioVolumeControl } from './MediaPreview'

export type ThemeBatchMode = 'OP' | 'ED' | 'ALL'

export interface BatchThemesResponse {
  items: ImportedItemDraft[]
  matchedAnimeCount: number
  missingAnimeCount: number
  source?: 'anisongdb' | 'jikan' | 'mixed'
  note?: string
}

export default function UserAnimeBatchStep({
  batchThemes,
  themeMode,
  initialSelection,
  taken,
  remaining,
  onBack,
  onImport,
}: {
  batchThemes: BatchThemesResponse
  themeMode: ThemeBatchMode
  initialSelection: string[]
  taken: ReadonlySet<string>
  remaining: number
  onBack: () => void
  onImport: (items: Draft[]) => void
}) {
  const [themeQuick, setThemeQuick] = useState('')
  const [selectedThemes, setSelectedThemes] = useState(initialSelection)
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
      <button className="text-btn" onClick={onBack}>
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
