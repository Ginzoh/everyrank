'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Award,
  Check,
  ChevronDown,
  Copy,
  Crown,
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
import { rankedPicks, renderCardBlob } from '@/lib/export-card'
import { rememberResult } from '@/lib/local-storage'
import { CopyButton, Modal } from './Controls'
import ItemAvatar from './ItemAvatar'
import MediaPreview, { AudioVolumeControl } from './MediaPreview'
import { useTheme } from './ThemeProvider'

export default function ResultsView({
  list,
  items,
  outcome,
  id,
  runKey,
  saving,
  updateToken,
  onRestart,
}: {
  list: ListInfo
  items: Item[]
  outcome: Outcome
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
  const [exporting, setExporting] = useState(false)
  const [pngPreview, setPngPreview] = useState<{
    url: string
    blob: Blob
  } | null>(null)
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
    return () => {
      if (pngPreview?.url) URL.revokeObjectURL(pngPreview.url)
    }
  }, [pngPreview])
  const picks = rankedPicks(outcome, items)
  const unranked = outcome.unrankedIds ?? []
  const byId = new Map(items.map((i) => [i.id, i]))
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
  async function openPngModal() {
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
      )
      const url = URL.createObjectURL(blob)
      setPngPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url)
        return { url, blob }
      })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setExporting(false)
    }
  }
  function closePngModal() {
    setPngPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url)
      return null
    })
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
    setPngError('')
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngPreview.blob }),
      ])
      setCopiedImg(true)
      setTimeout(() => setCopiedImg(false), 2500)
    } catch {
      setPngError(
        'Direct clipboard image copy is not supported here — right-click the image to copy it.',
      )
    }
  }
  async function createDirectPngLink() {
    if (!pngPreview || pngLink) return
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
      setPngLink(url)
    } catch (e) {
      setPngError(errorMessage(e))
    } finally {
      setUploadingPng(false)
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
          onClick={openPngModal}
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
      <div className={'podium size-' + Math.min(3, picks.length)}>
        {picks.slice(0, 3).map((p, i) => (
          <article
            key={p.item.id}
            className={'podium-card spot-' + i + ' medal-' + p.rank}
          >
            <div className="medal">
              {p.rank === 1 ? <Crown /> : <Award />}#{p.rank}
              {p.tied && ' · Tied'}
            </div>
            <ItemAvatar title={p.item.title} src={p.item.imageUrl} eager />
            <h2>{p.item.title}</h2>
            <p>{p.item.subtitle}</p>
          </article>
        ))}
      </div>
      <section className="stack">
        <div className="section-head">
          <h2>Full ranking</h2>
          <div className="actions">
            {picks.some((p) => p.item.mediaType === 'audio' && p.item.mediaUrl) && (
              <AudioVolumeControl className="hud-volume" />
            )}
            <span className="badge">{picks.length} items</span>
          </div>
        </div>
        <div className="rank-table">
          {picks.map((p) => (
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
              </div>
              {p.item.mediaUrl && (
                <MediaPreview url={p.item.mediaUrl} type={p.item.mediaType} />
              )}
            </div>
          ))}
        </div>
      </section>
      {!!unranked.length && (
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
            <div className="actions">
              <button
                type="button"
                className="btn primary compact"
                onClick={triggerPngDownload}
              >
                <Download />
                Download PNG
              </button>
              <button
                type="button"
                className="btn secondary compact"
                onClick={copyPngImage}
              >
                {copiedImg ? <Check /> : <Copy />}
                {copiedImg ? 'Image copied' : 'Copy Image'}
              </button>
              {!pngLink && (
                <button
                  type="button"
                  className="btn secondary compact"
                  onClick={createDirectPngLink}
                  disabled={uploadingPng}
                >
                  <Link2 />
                  {uploadingPng ? 'Creating link…' : 'Get Direct PNG Link'}
                </button>
              )}
              <a
                className="btn secondary compact"
                href={pngLink || pngPreview.url}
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
            <div className="png-preview-wrap">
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
