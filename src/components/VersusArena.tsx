'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { nanoid } from 'nanoid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Equal,
  FastForward,
  Globe,
  Keyboard,
  Layers3,
  LogOut,
  Minus,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Swords,
  Trophy,
  X,
} from 'lucide-react'
import {
  canUndo,
  createRankingSession,
  deserializeSession,
  estimateComparisons,
  getCurrentMatchup,
  getProgress,
  getResult,
  isComplete,
  serializeSession,
  submitChoice,
  undoChoice,
  type Choice,
  type RankingAlgorithm,
  type RankingSession,
} from '@/lib/ranking'
import {
  createdLists,
  progressFor,
  recentResults,
  rememberResult,
  saveProgress,
  type RecentResult,
  type SavedProgress,
} from '@/lib/local-storage'
import {
  AUDIO_MIRROR_LABELS,
  detectAudioMirrorRegion,
  getStoredAudioMirror,
  isAmqAudioUrl,
  setStoredAudioMirror,
  type AudioMirrorPref,
  type AudioMirrorRegion,
} from '@/lib/audio-mirror'
import {
  AZERTY_SHORTCUTS,
  QWERTY_SHORTCUTS,
  detectKeyboardShortcuts,
  formatKeyLabel,
  loadStoredShortcuts,
  saveStoredShortcuts,
  type ShortcutAction,
  type ShortcutMap,
  type ShortcutPreset,
} from '@/lib/shortcuts'
import { api, modes, type Item, type ListInfo, type Outcome } from '@/lib/ui-model'
import type { CommunitySummary } from '@/lib/community-ranking'
import CommunityRanking from './CommunityRanking'
import { CopyButton, Modal } from './Controls'
import ItemAvatar from './ItemAvatar'
import MediaPreview, { AudioVolumeControl, stopPreview } from './MediaPreview'
import ResultsView from './ResultsView'

const modeCards = [
  {
    id: 'ford_johnson',
    icon: Swords,
    detail: 'Find your exact order with Ford-Johnson comparisons.',
  },
  {
    id: 'merge_ties',
    icon: Scale,
    detail: 'Let equally loved picks share a place.',
  },
  {
    id: 'top_k',
    icon: FastForward,
    detail: 'Find your favorites and leave the rest unranked.',
  },
] as const
function MatchCard({
  item,
  side,
  pick,
}: {
  item: Item
  side: 'left' | 'right'
  pick: () => void
}) {
  return (
    <article className={'match-card ' + side}>
      <button
        className="match-pick"
        onClick={pick}
        aria-label={'Pick ' + item.title}
      >
        <ItemAvatar
          className="match-art"
          title={item.title}
          src={item.imageUrl}
          eager
        />
        <span className="match-info">
          <strong>{item.title}</strong>
          {item.subtitle && <small>{item.subtitle}</small>}
          {item.tags.length > 0 && (
            <span className="tags">
              {item.tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </span>
          )}
        </span>
      </button>
      {item.mediaUrl && (
        <div className="match-media">
          <MediaPreview
            url={item.mediaUrl}
            type={item.mediaType}
            preload="metadata"
            showSeekBar
          />
        </div>
      )}
    </article>
  )
}
export default function VersusArena({
  list,
  items,
  community,
  recentKey,
}: {
  list: ListInfo
  items: Item[]
  community: CommunitySummary
  recentKey?: string
}) {
  const [showCommunity, setShowCommunity] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [tagSearch, setTagSearch] = useState('')
  const [tagsExpanded, setTagsExpanded] = useState(false)
  const [mode, setMode] = useState<RankingAlgorithm>(list.defaultMode)
  const [k, setK] = useState(list.defaultTopK || 5)
  const [session, setSession] = useState<RankingSession | null>(null)
  const [resume, setResume] = useState<{
    save: SavedProgress
    session: RankingSession
  } | null>(null)
  const [editable, setEditable] = useState(false)
  const [runId, setRunId] = useState('')
  const [exit, setExit] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [rebinding, setRebinding] = useState<ShortcutAction | null>(null)
  const [shortcutPreset, setShortcutPreset] = useState<ShortcutPreset>('auto')
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(QWERTY_SHORTCUTS)
  const [audioMirror, setAudioMirror] = useState<AudioMirrorPref>('auto')
  const [detectedMirror, setDetectedMirror] = useState<AudioMirrorRegion>('nae')
  const [recent, setRecent] = useState<RecentResult | null>(null)
  const [lastCompleted, setLastCompleted] = useState<RecentResult | null>(null)
  const [savedUpdateToken, setSavedUpdateToken] = useState<string | undefined>(
    undefined,
  )
  const [autoSaving, setAutoSaving] = useState(false)
  const [status, setStatus] = useState('')
  const savedKeysRef = useRef<Set<string>>(new Set())
  const router = useRouter()
  const byId = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  )
  useEffect(() => {
    setEditable(createdLists().some((l) => l.slug === list.slug))
    const allRecent = recentResults()
    const matchingRecent = recentKey
      ? allRecent.find((r) => r.key === recentKey && r.slug === list.slug) ||
        null
      : null
    setRecent(matchingRecent)
    setLastCompleted(allRecent.find((r) => r.slug === list.slug) || null)
    const save = progressFor(list.slug)
    if (!save) return
    try {
      const session = deserializeSession(save.serialized)
      if (
        isComplete(session) ||
        !session.initialOrder.every((id) => byId.has(id))
      )
        throw new Error()
      setResume({ save, session })
    } catch {
      saveProgress(list.slug, null)
      setStatus(
        'This list changed or the saved run could not be restored. Start a fresh ranking below.',
      )
    }
    setAudioMirror(getStoredAudioMirror())
    setDetectedMirror(detectAudioMirrorRegion())
    // Load saved shortcuts or auto-detect keyboard layout (AZERTY, QWERTY, QWERTZ, etc.)
    const stored = loadStoredShortcuts()
    if (stored && stored.preset !== 'auto') {
      setShortcutPreset(stored.preset)
      setShortcuts(stored.bindings)
    } else {
      let active = true
      detectKeyboardShortcuts().then((detected) => {
        if (active) {
          setShortcutPreset('auto')
          setShortcuts(detected)
        }
      })
      return () => {
        active = false
      }
    }
  }, [list.slug, byId, recentKey])
  const hasAudio = useMemo(
    () => items.some((i) => i.mediaType === 'audio' && Boolean(i.mediaUrl)),
    [items],
  )
  const hasAmqAudio = useMemo(
    () => items.some((i) => isAmqAudioUrl(i.mediaUrl)),
    [items],
  )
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
  const subset = items.filter(
    (i) => !tags.length || i.tags.some((t) => tags.includes(t)),
  )
  const maxK = Math.min(25, subset.length - 1)
  const actualK = Math.min(Math.max(3, k), maxK)
  const effectiveMode = mode === 'top_k' && maxK < 3 ? 'ford_johnson' : mode
  const finish = useCallback(
    (next: RankingSession, key: string, selectedTags: string[]) => {
      const result = getResult(next)
      if (result) {
        const outcome: Outcome = {
          ...result,
          authorName: 'Anonymous',
          comparisonsCount: next.choices.length,
          algorithm: next.algorithm,
        }
        const record: RecentResult = {
          key,
          title: list.title,
          slug: list.slug,
          outcome,
        }
        rememberResult(record)
        saveProgress(list.slug, null)
        setResume(null)
        setRecent(record)
        setLastCompleted(record)
        setSavedUpdateToken(undefined)

        if (!savedKeysRef.current.has(key)) {
          savedKeysRef.current.add(key)
          setAutoSaving(true)
          api<{ id: string; updateToken?: string }>('/api/results', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              listSlug: list.slug,
              authorName: outcome.authorName,
              algorithm: outcome.algorithm,
              comparisonsCount: outcome.comparisonsCount,
              rankedItems: outcome.entries,
              unrankedIds: outcome.unrankedIds ?? [],
            }),
          })
            .then(({ id, updateToken }) => {
              const savedRecord: RecentResult = { ...record, id }
              rememberResult(savedRecord)
              setRecent((curr) =>
                curr?.key === key ? savedRecord : curr,
              )
              setLastCompleted(savedRecord)
              setSavedUpdateToken(updateToken)
              window.history.replaceState(null, '', '/result/' + id)
              router.refresh()
            })
            .catch(() => {
              // User can still manually publish from ResultsView if auto-save failed
            })
            .finally(() => {
              setAutoSaving(false)
            })
        }
      } else {
        const save = {
          serialized: serializeSession(next),
          updatedAt: Date.now(),
          tags: selectedTags,
          runId: key,
        }
        saveProgress(list.slug, save)
        setResume({ session: next, save })
      }
      setSession(next)
    },
    [list.slug, list.title, router],
  )
  function start() {
    const key = nanoid()
    const next = createRankingSession(
      subset.map((i) => i.id),
      {
        algorithm: effectiveMode,
        topK: actualK,
        seed: Math.floor(Math.random() * 0x7fffffff),
      },
    )
    setRunId(key)
    setStatus('')
    finish(next, key, tags)
  }
  const act = useCallback(
    (choice: Choice | 'undo') => {
      if (
        !session ||
        isComplete(session) ||
        exit ||
        (choice === 'tie' && !getCurrentMatchup(session)?.allowTie)
      )
        return
      stopPreview()
      finish(
        choice === 'undo' ? undoChoice(session) : submitChoice(session, choice),
        runId,
        tags,
      )
    },
    [session, exit, finish, runId, tags],
  )
  useEffect(() => {
    if (!rebinding) return
    function capture(e: KeyboardEvent) {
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
        [rebinding!]: {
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
  }, [rebinding, shortcuts])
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
  useEffect(() => {
    if (
      !session ||
      isComplete(session) ||
      exit ||
      shortcutsOpen ||
      rebinding ||
      recent
    )
      return
    function keydown(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      if (
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        target.isContentEditable ||
        target.closest('input,textarea,select,dialog')
      )
        return
      let action: Choice | 'undo' | null = null
      if (e.code === 'ArrowLeft' || e.code === shortcuts.left.code) {
        action = 'left'
      } else if (e.code === 'ArrowRight' || e.code === shortcuts.right.code) {
        action = 'right'
      } else if (e.code === 'ArrowDown' || e.code === shortcuts.tie.code) {
        action = 'tie'
      } else if (e.code === 'Backspace' || e.code === shortcuts.undo.code) {
        action = 'undo'
      }
      if (action) {
        e.preventDefault()
        act(action)
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [session, act, exit, shortcutsOpen, rebinding, recent, shortcuts])
  if (recent)
    return (
      <ResultsView
        list={list}
        items={items}
        outcome={recent.outcome}
        community={community}
        id={recent.id}
        runKey={recent.key}
        saving={autoSaving}
        updateToken={savedUpdateToken}
        onRestart={() => {
          setRecent(null)
          setSession(null)
          setSavedUpdateToken(undefined)
          window.history.replaceState(null, '', '/r/' + list.slug)
        }}
      />
    )
  const match = session && getCurrentMatchup(session)
  if (session && match) {
    const progress = getProgress(session)
    return (
      <div className="wrap arena page-pad">
        <div className="hud panel">
          <div className="section-head">
            <div className="row">
              <Swords className="accent" />
              <h2>{list.title}</h2>
            </div>
            <div className="actions">
              <span className="badge">{modes[session.algorithm]}</span>
              {hasAudio && <AudioVolumeControl className="hud-volume" />}
              {hasAmqAudio && (
                <div className="sort-field" title="Audio mirror server">
                  <Globe size={14} />
                  <select
                    aria-label="Audio mirror server"
                    value={audioMirror}
                    onChange={(e) => {
                      const next = e.target.value as AudioMirrorPref
                      stopPreview()
                      setAudioMirror(next)
                      setStoredAudioMirror(next)
                    }}
                  >
                    <option value="auto">
                      Auto ({AUDIO_MIRROR_LABELS[detectedMirror]})
                    </option>
                    <option value="eu">Europe (EU)</option>
                    <option value="naw">US West / Asia</option>
                    <option value="nae">US East</option>
                  </select>
                </div>
              )}
              <button
                disabled={!canUndo(session)}
                className="btn compact secondary"
                onClick={() => act('undo')}
              >
                <RotateCcw />
                Undo <kbd>{shortcuts.undo.label}</kbd>
              </button>
              <button
                className="btn compact secondary"
                onClick={() => {
                  setRebinding(null)
                  setShortcutsOpen(true)
                }}
              >
                <Keyboard />
                Keys
              </button>
              <button
                className="btn secondary compact"
                onClick={() => {
                  stopPreview()
                  setExit(true)
                }}
              >
                <LogOut />
                Exit / Reset
              </button>
            </div>
          </div>
          <div
            className="meter"
            role="progressbar"
            aria-label="Ranking progress"
            aria-valuenow={progress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: progress.percent + '%' }} />
          </div>
          <div className="row spread mono">
            <small>
              Comparison #{progress.comparisonsDone + 1} · ~
              {progress.remainingWorstCase} remaining
            </small>
            <small>{progress.percent}%</small>
          </div>
        </div>
        <h1 className="arena-title">Which do you prefer?</h1>
        <div className="versus-grid">
          <MatchCard
            side="left"
            key={'L' + match.leftId}
            item={byId.get(match.leftId)!}
            pick={() => act('left')}
          />
          <span className="vs">VS</span>
          <MatchCard
            side="right"
            key={'R' + match.rightId}
            item={byId.get(match.rightId)!}
            pick={() => act('right')}
          />
        </div>
        <div className="vote-controls">
          <button className="btn secondary" onClick={() => act('left')}>
            <ArrowLeft />
            Pick left <kbd>{shortcuts.left.label}</kbd>
          </button>
          {match.allowTie && (
            <button className="btn secondary" onClick={() => act('tie')}>
              <Equal />
              Tie <kbd>{shortcuts.tie.label}</kbd>
            </button>
          )}
          <button className="btn secondary" onClick={() => act('right')}>
            Pick right <kbd>{shortcuts.right.label}</kbd>
            <ArrowRight />
          </button>
        </div>
        {shortcutsOpen && (
          <Modal
            title="Keyboard shortcuts"
            onClose={() => {
              setRebinding(null)
              setShortcutsOpen(false)
            }}
          >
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
        )}
        {exit && (
          <Modal title="Leave this matchup?" onClose={() => setExit(false)}>
            <p>Your choices are saved in this browser.</p>
            <div className="actions">
              <button
                className="btn primary"
                onClick={() => {
                  setSession(null)
                  setExit(false)
                }}
              >
                Save and exit
              </button>
              <button
                className="btn secondary"
                onClick={() => {
                  saveProgress(list.slug, null)
                  setResume(null)
                  setSession(null)
                  setExit(false)
                }}
              >
                Reset progress
              </button>
              <button className="text-btn" onClick={() => setExit(false)}>
                Keep ranking
              </button>
            </div>
          </Modal>
        )}
      </div>
    )
  }
  const setupHeading = (
    <>
      {community.totalResults > 0 && (
        <div className="segmented-control" role="group" aria-label="Ranking view">
          <button type="button" aria-pressed={!showCommunity} onClick={() => setShowCommunity(false)}>
            Rank Now
          </button>
          <button type="button" aria-pressed={showCommunity} onClick={() => setShowCommunity(true)}>
            Community Ranking ({community.totalResults})
          </button>
        </div>
      )}
      <section className="panel setup-head">
        <ItemAvatar
          title={list.title}
          src={list.coverImage || items[0]?.imageUrl}
          eager
        />
        <div className="stack">
          <div className="eyebrow">
            <Swords />
            Versus arena · {list.category}
          </div>
          <h1>{list.title}</h1>
          <p>{list.description}</p>
          <div className="actions">
            <small className="row">
              <Layers3 />
              {items.length} items
            </small>
            <small className="row">
              <Play />
              {list.playsCount} plays
            </small>
            <CopyButton value={'/r/' + list.slug} />
            {editable && (
              <Link
                className="btn secondary compact"
                href={'/edit/' + list.slug}
              >
                <Pencil />
                Edit
              </Link>
            )}
          </div>
        </div>
      </section>
    </>
  )
  if (showCommunity && community.totalResults > 0) {
    return (
      <div className="wrap page-pad setup stack">
        {setupHeading}
        {community.totalResults === 1 && (
          <p className="muted">Based on 1 completed ranking — share this link so more people contribute to the consensus!</p>
        )}
        <CommunityRanking community={community} byId={byId} showPodium />
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => setShowCommunity(false)}>
            Rank Now <ArrowRight />
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="wrap page-pad setup stack">
      {setupHeading}
      {resume && (
        <section className="panel resume row spread">
          <div>
            <h3>Pick up where you left off</h3>
            <small>
              {modes[resume.session.algorithm]} ·{' '}
              {resume.session.choices.length} comparisons saved
            </small>
          </div>
          <div className="actions">
            <button
              className="btn primary"
              onClick={() => {
                setSession(resume.session)
                setRunId(resume.save.runId || nanoid())
                setTags(resume.save.tags || [])
              }}
            >
              Resume Progress
            </button>
            <button
              className="btn secondary"
              onClick={() => {
                saveProgress(list.slug, null)
                setResume(null)
              }}
            >
              Discard &amp; Start Fresh
            </button>
          </div>
        </section>
      )}
      {!resume && lastCompleted && (
        <section className="panel resume row spread">
          <div>
            <h3>Your latest ranking</h3>
            <small>
              {(() => {
                const topId = lastCompleted.outcome.entries[0]?.itemIds[0]
                const topTitle = topId ? byId.get(topId)?.title : null
                return [
                  topTitle ? `#1 ${topTitle}` : null,
                  modes[lastCompleted.outcome.algorithm],
                  `${lastCompleted.outcome.comparisonsCount} comparisons`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              })()}
            </small>
          </div>
          <div className="actions">
            {lastCompleted.id ? (
              <Link
                className="btn primary compact"
                href={'/result/' + lastCompleted.id}
              >
                <Trophy />
                View Result <ArrowRight />
              </Link>
            ) : (
              <button
                className="btn primary compact"
                onClick={() => setRecent(lastCompleted)}
              >
                <Trophy />
                View Result <ArrowRight />
              </button>
            )}
          </div>
        </section>
      )}
      {status && <p role="status">{status}</p>}
      {availableTags.length > 0 && (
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
                {subset.length === items.length
                  ? `${items.length} items`
                  : `${subset.length} / ${items.length} items`}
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
      )}
      <section className="stack">
        <h2>Choose a ranking mode</h2>
        <div className="mode-grid">
          {modeCards.map(({ id, icon: Icon, detail }) => (
            <button
              key={id}
              disabled={id === 'top_k' && maxK < 3}
              aria-pressed={effectiveMode === id}
              onClick={() => setMode(id)}
              className={
                'panel mode-card ' + (effectiveMode === id ? 'chosen' : '')
              }
            >
              <span className="row spread">
                <Icon />
                {effectiveMode === id && <Check size={16} />}
              </span>
              <strong>{modes[id]}</strong>
              <p>{detail}</p>
              <span className="badge">
                {id === 'top_k' && maxK < 3
                  ? 'Needs 4 items'
                  : '~' +
                    estimateComparisons(subset.length, id, actualK).typical +
                    ' clicks'}
              </span>
            </button>
          ))}
        </div>
        {effectiveMode === 'top_k' && (
          <div className="row">
            <Trophy size={18} />
            <strong>Top {actualK}</strong>
            <button
              className="icon-btn"
              aria-label="Decrease Top K"
              disabled={actualK <= 3}
              onClick={() => setK(actualK - 1)}
            >
              <Minus />
            </button>
            <button
              className="icon-btn"
              aria-label="Increase Top K"
              disabled={actualK >= maxK}
              onClick={() => setK(actualK + 1)}
            >
              <Plus />
            </button>
          </div>
        )}
      </section>
      <div className="actions">
        <button
          disabled={subset.length < 2 || !!resume}
          className="btn primary"
          onClick={start}
        >
          Start Ranking <ArrowRight />
        </button>
        {subset.length < 2 && <small>Select at least two items.</small>}
      </div>
    </div>
  )
}
