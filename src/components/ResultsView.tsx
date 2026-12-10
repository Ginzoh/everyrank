'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers3,
  Link2,
  Trophy,
} from 'lucide-react'
import {
  api,
  errorMessage,
  modes,
  type Item,
  type ListInfo,
  type Outcome,
} from '@/lib/ui-model'
import type { CommunitySummary } from '@/lib/community-ranking'
import { rankedPicks, renderCardBlob, type ExportCardLayout } from '@/lib/export-card'
import { rememberResult } from '@/lib/local-storage'
import CommunityRanking from './CommunityRanking'
import { CopyButton, Modal } from './Controls'
import ItemAvatar from './ItemAvatar'
import MediaPreview, { AudioVolumeControl } from './MediaPreview'
import RankingPodium from './RankingPodium'
import { useTheme } from './ThemeProvider'

const pngLayouts: Array<{ id: ExportCardLayout; label: string; minPicks: number }> = [
  { id: 'top10', label: 'Top 10', minPicks: 11 },
  { id: 'top15', label: 'Top 15', minPicks: 11 },
  { id: 'top30', label: 'Top 30 (2-col)', minPicks: 16 },
]

function RankDelta({ delta }: { delta: number }) {
  const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'equal'
  return (
    <span className={`badge rank-delta ${direction}`}>
      {delta > 0 ? `▲ +${delta} vs avg` : delta < 0 ? `▼ ${delta} vs avg` : '= Consensus'}
    </span>
  )
}

export default function ResultsView({
  list,
  items,
  outcome,
  community,
  id,
  runKey,
  saving,
  updateToken,
  onRestart,
}: {
  list: ListInfo
  items: Item[]
  outcome: Outcome
  community?: CommunitySummary
  id?: string
  runKey?: string
  saving?: boolean
  updateToken?: string
  onRestart?: () => void
}) {
  const [name, setName] = useState(
    outcome.authorName === 'Anonymous' ? '' : outcome.authorName,
  )
  const [savedAuthor, setSavedAuthor] = useState(outcome.authorName)
  const [publishing, setPublishing] = useState(false)
  const [nameSaved, setNameSaved] = useState(false)
  const [showCommunity, setShowCommunity] = useState(false)
  const [showDelta, setShowDelta] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [pngLayout, setPngLayout] = useState<ExportCardLayout>('top15')
  const [pngPreview, setPngPreview] = useState<{
    url: string
    blob: Blob
  } | null>(null)
  const previewResource = useRef<{ url: string | null; revision: number }>({ url: null, revision: 0 })
  const [pngLink, setPngLink] = useState('')
  const [uploadingPng, setUploadingPng] = useState(false)
  const [copiedImg, setCopiedImg] = useState(false)
  const [pngError, setPngError] = useState('')
  const [error, setError] = useState('')
  const [published, setPublished] = useState(id)
  const [token, setToken] = useState(updateToken)
  const { dark } = useTheme()
  const router = useRouter()
  useEffect(() => {
    if (id) setPublished(id)
  }, [id])
  useEffect(() => {
    if (updateToken) setToken(updateToken)
  }, [updateToken])
  useEffect(() => {
    const resource = previewResource.current
    return () => {
      resource.revision++
      if (resource.url) URL.revokeObjectURL(resource.url)
    }
  }, [])
  const picks = rankedPicks(outcome, items)
  const availableCommunity = community && community.totalResults >= 2 ? community : undefined
  const communityRanks = new Map(availableCommunity?.entries.map(({ itemId, rank }) => [itemId, rank]))
  const visibleCommunity = showCommunity ? availableCommunity : undefined
  const unranked = outcome.unrankedIds ?? []
  const byId = new Map(items.map((i) => [i.id, i]))
  const displayedItems = visibleCommunity
    ? visibleCommunity.entries.map(({ itemId }) => byId.get(itemId))
    : picks.map(({ item }) => item)
  const author = name.trim() || 'Anonymous'
  async function saveName() {
    if (!published || !token) return
    setPublishing(true)
    setError('')
    setNameSaved(false)
    try {
      await api(`/api/results/${published}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorName: author, updateToken: token }),
      })
      setSavedAuthor(author)
      setNameSaved(true)
      rememberResult({
        key: runKey || published,
        id: published,
        slug: list.slug,
        title: list.title,
        outcome: { ...outcome, authorName: author },
      })
      router.refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPublishing(false)
    }
  }
  async function publish() {
    setPublishing(true)
    setError('')
    try {
      const { id: createdId, updateToken: nextToken } = await api<{
        id: string
        updateToken?: string
      }>('/api/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listSlug: list.slug,
          authorName: author,
          algorithm: outcome.algorithm,
          comparisonsCount: outcome.comparisonsCount,
          rankedItems: outcome.entries,
          unrankedIds: unranked,
        }),
      })
      setPublished(createdId)
      setSavedAuthor(author)
      if (nextToken) setToken(nextToken)
      rememberResult({
        key: runKey || createdId,
        id: createdId,
        slug: list.slug,
        title: list.title,
        outcome: { ...outcome, authorName: author },
      })
      navigator.clipboard
        ?.writeText(location.origin + '/result/' + createdId)
        .catch(() => {})
      window.history.replaceState(null, '', '/result/' + createdId)
      router.refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPublishing(false)
    }
  }
  async function updatePng(layout: ExportCardLayout) {
    const resource = previewResource.current
    const revision = ++resource.revision
    const updating = !!pngPreview
    setExporting(true)
    setError('')
    setPngError('')
    setCopiedImg(false)
    setPngLink('')
    try {
      const blob = await renderCardBlob(
        list.title,
        { ...outcome, authorName: savedAuthor || author },
        picks,
        dark,
        layout,
      )
      if (revision !== resource.revision) return
      const url = URL.createObjectURL(blob)
      if (resource.url) URL.revokeObjectURL(resource.url)
      resource.url = url
      setPngPreview({ url, blob })
      setPngLayout(layout)
    } catch (e) {
      if (revision === resource.revision) {
        if (updating) setPngError(errorMessage(e))
        else setError(errorMessage(e))
      }
    } finally {
      if (revision === resource.revision) setExporting(false)
    }
  }
  function closePngModal() {
    const resource = previewResource.current
    resource.revision++
    if (resource.url) URL.revokeObjectURL(resource.url)
    resource.url = null
    setPngPreview(null)
    setExporting(false)
    setUploadingPng(false)
    setPngLink('')
    setPngError('')
    setCopiedImg(false)
  }
  function triggerPngDownload() {
    if (!pngPreview) return
    const a = document.createElement('a')
    a.href = pngPreview.url
    a.download = list.slug + '-ranking.png'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }
  async function copyPngImage() {
    if (!pngPreview) return
    const resource = previewResource.current
    const revision = resource.revision
    setPngError('')
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngPreview.blob }),
      ])
      if (revision === resource.revision) {
        setCopiedImg(true)
        setTimeout(() => {
          if (revision === resource.revision) setCopiedImg(false)
        }, 2500)
      }
    } catch {
      if (revision !== resource.revision) return
      setPngError(
        'Direct clipboard image copy is not supported here — right-click the image to copy it.',
      )
    }
  }
  async function createDirectPngLink() {
    if (!pngPreview || pngLink) return
    const resource = previewResource.current
    const revision = resource.revision
    setUploadingPng(true)
    setPngError('')
    try {
      const form = new FormData()
      form.append('kind', 'export')
      form.append(
        'file',
        new File([pngPreview.blob], `${list.slug}-ranking.png`, {
          type: 'image/png',
        }),
      )
      const { url } = await api<{ url: string }>('/api/upload', {
        method: 'POST',
        body: form,
      })
      if (revision === resource.revision) setPngLink(url)
    } catch (e) {
      if (revision === resource.revision) setPngError(errorMessage(e))
    } finally {
      if (revision === resource.revision) setUploadingPng(false)
    }
  }
  return (
    <div className="wrap page-pad results stack">
      <div className="page-intro">
        <div className="eyebrow">
          <Trophy />
          Final ranking
        </div>
        <h1>{list.title}</h1>
        <p className="muted">
          {published ? savedAuthor + ' · ' : ''}
          {modes[outcome.algorithm]} · {outcome.comparisonsCount} comparisons ·{' '}
          {picks.length} ranked
        </p>
      </div>
      {saving && !published ? (
        <p role="status" className="muted">
          Saving your ranking…
        </p>
      ) : !published ? (
        <section className="panel publish-bar">
          <label>
            Your name <small>(optional)</small>
            <input
              maxLength={120}
              placeholder="Anonymous"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button
            className="btn primary"
            disabled={publishing}
            onClick={publish}
          >
            <Link2 />
            {publishing ? 'Publishing…' : 'Publish Shareable Result Link'}
          </button>
        </section>
      ) : token ? (
        <section className="panel publish-bar">
          <label>
            Your name <small>(optional)</small>
            <input
              maxLength={120}
              placeholder="Anonymous"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setNameSaved(false)
              }}
            />
          </label>
          <button
            className="btn secondary"
            disabled={publishing || author === savedAuthor}
            onClick={saveName}
          >
            <Check />
            {publishing
              ? 'Saving…'
              : nameSaved
                ? 'Name saved'
                : 'Save name'}
          </button>
        </section>
      ) : null}
      <div className="actions">
        <button
          className="btn secondary"
          onClick={() => updatePng(picks.length <= 10 ? 'top10' : pngLayout)}
          disabled={exporting}
        >
          <ImageIcon />
          {exporting ? 'Creating PNG…' : 'Export PNG Card'}
        </button>
        {published && <CopyButton value={'/result/' + published} />}
        <CopyButton
          value={picks.map((p) => p.rank + '. ' + p.item.title).join('\n')}
        >
          Copy as Text
        </CopyButton>
      </div>
      {published && (
        <label className="shared-url">
          Shareable result link
          <input
            readOnly
            value={
              typeof window === 'undefined'
                ? '/result/' + published
                : window.location.origin + '/result/' + published
            }
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <RankingPodium picks={picks} />
      <section className="stack">
        <div className="section-head full-ranking-head">
          <div className="actions">
            <h2>Full ranking</h2>
            {availableCommunity && (
              <>
                <div className="segmented-control" role="group" aria-label="Full ranking view">
                  <button type="button" aria-pressed={!showCommunity} onClick={() => setShowCommunity(false)}>
                    Your Ranking
                  </button>
                  <button type="button" aria-pressed={showCommunity} onClick={() => setShowCommunity(true)}>
                    Community ({availableCommunity.totalResults})
                  </button>
                </div>
                {!showCommunity && (
                  <button
                    type="button"
                    aria-pressed={showDelta}
                    className={'pill ' + (showDelta ? 'active' : '')}
                    onClick={() => setShowDelta((v) => !v)}
                  >
                    Compare vs. avg
                  </button>
                )}
              </>
            )}
          </div>
          <div className="actions">
            {displayedItems.some((item) => item?.mediaType === 'audio' && item.mediaUrl) && (
              <AudioVolumeControl className="hud-volume" />
            )}
            <span className="badge">{displayedItems.length} items</span>
          </div>
        </div>
        {visibleCommunity ? (
          <CommunityRanking
            community={visibleCommunity}
            byId={byId}
            yourRanks={new Map(picks.map(({ item, rank }) => [item.id, rank]))}
          />
        ) : (
          <div className="rank-table">
            {picks.map((p) => {
              const consensusRank = communityRanks.get(p.item.id)
              return (
                <div className="rank-row" key={p.item.id}>
                  <span className="rank-num">#{p.rank}</span>
                  <ItemAvatar title={p.item.title} src={p.item.imageUrl} />
                  <div className="grow">
                    <strong>
                      {p.item.title} {p.tied && <span className="badge">Tied</span>}
                    </strong>
                    <small>{p.item.subtitle}</small>
                    <div className="tags">
                      {p.item.tags.map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </div>
                    {showDelta && consensusRank !== undefined && (
                      <div className="rank-stats"><RankDelta delta={consensusRank - p.rank} /></div>
                    )}
                  </div>
                  {p.item.mediaUrl && (
                    <MediaPreview url={p.item.mediaUrl} type={p.item.mediaType} />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>
      {!visibleCommunity && !!unranked.length && (
        <details className="panel bulk">
          <summary>
            <Layers3 size={17} />
            Unranked remaining ({unranked.length})<ChevronDown />
          </summary>
          {unranked.map((id) => (
            <div className="rank-row" key={id}>
              <ItemAvatar
                title={byId.get(id)?.title || 'Removed item'}
                src={byId.get(id)?.imageUrl}
              />
              <strong>{byId.get(id)?.title || 'Removed item'}</strong>
            </div>
          ))}
        </details>
      )}
      <div>
        <Link
          className="btn primary"
          href={'/r/' + list.slug}
          onClick={onRestart}
        >
          Rank This List Yourself <ArrowRight />
        </Link>
      </div>
      {pngPreview && (
        <Modal
          title="Ranking Card PNG"
          className="modal-wide"
          onClose={closePngModal}
        >
          <div className="stack png-modal-body">
            {picks.length > 10 && (
              <div className="actions">
                <div className="segmented-control" role="group" aria-label="PNG card layout">
                  {pngLayouts.filter(({ minPicks }) => picks.length >= minPicks).map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={pngLayout === id}
                      disabled={exporting || uploadingPng}
                      onClick={() => { if (id !== pngLayout) void updatePng(id) }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {exporting && <small role="status">Updating preview…</small>}
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn primary compact"
                onClick={triggerPngDownload}
                disabled={exporting}
              >
                <Download />
                Download PNG
              </button>
              <button
                type="button"
                className="btn secondary compact"
                onClick={copyPngImage}
                disabled={exporting}
              >
                {copiedImg ? <Check /> : <Copy />}
                {copiedImg ? 'Image copied' : 'Copy Image'}
              </button>
              {!pngLink && (
                <button
                  type="button"
                  className="btn secondary compact"
                  onClick={createDirectPngLink}
                  disabled={exporting || uploadingPng}
                >
                  <Link2 />
                  {uploadingPng ? 'Creating link…' : 'Get Direct PNG Link'}
                </button>
              )}
              <a
                className="btn secondary compact"
                href={exporting ? undefined : pngLink || pngPreview.url}
                aria-disabled={exporting}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink />
                Open in new tab
              </a>
            </div>
            {pngLink && (
              <div className="png-link-bar">
                <input
                  aria-label="Direct PNG link"
                  readOnly
                  value={
                    typeof window === 'undefined'
                      ? pngLink
                      : window.location.origin + pngLink
                  }
                  onFocus={(e) => e.target.select()}
                />
                <CopyButton value={pngLink}>Copy PNG Link</CopyButton>
              </div>
            )}
            {pngError && <p role="alert">{pngError}</p>}
            <p className="muted" style={{ fontSize: 12 }}>
              Right-click the image below to copy, save, or open it directly.
            </p>
            <div className="png-preview-wrap" aria-busy={exporting}>
              <img
                src={pngPreview.url}
                alt={`${list.title} ranking card`}
                className="png-preview-img"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
