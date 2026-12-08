'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Database,
  FileText,
  Globe2,
  HelpCircle,
  Layers3,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import {
  api,
  categories,
  errorMessage,
  itemKey,
  modes,
  type Draft,
  type Item,
  type ListInfo,
} from '@/lib/ui-model'
import { createdLists, rememberList } from '@/lib/local-storage'
import { isSafeMediaUrl, parseMediaUrl } from '@/lib/media/parser'
import { CopyButton, Modal } from './Controls'
import ApiImporterModal from './ApiImporterModal'
import ItemAvatar from './ItemAvatar'

const modeHints: Record<keyof typeof modes, string> = {
  ford_johnson:
    'Ford-Johnson sort: finds a full 1..N ranking in the fewest possible comparisons (no ties).',
  merge_ties:
    'Tie-aware merge sort: lets voters mark matchups as equal so favorites can share a rank.',
  top_k:
    'Tournament selection: finds only the Top K favorites from large lists in far fewer clicks.',
}
const blank = (): Draft => ({
  title: '',
  subtitle: '',
  tags: [],
  imageUrl: null,
  mediaUrl: null,
  mediaType: 'none',
  sourceProvider: null,
  sourceExternalId: null,
})
const tagsFrom = (s: string) => [
  ...new Set(
    s
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  ),
]
const urlField = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) => !v || isSafeMediaUrl(v),
    'Use an HTTP(S) URL or an uploaded image',
  )
  .nullable()
  .optional()
const draftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional(),
  tags: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  imageUrl: urlField,
  mediaUrl: urlField,
})
function normalize(value: unknown): Draft {
  const fields = draftSchema.parse(value)
  const media = parseMediaUrl(fields.mediaUrl || '')
  return {
    ...blank(),
    ...fields,
    subtitle: fields.subtitle ?? '',
    tags: fields.tags ?? [],
    imageUrl: fields.imageUrl || media?.thumbnailUrl || null,
    mediaUrl: media?.cleanUrl || null,
    mediaType: media?.mediaType || 'none',
  }
}
function ImageField({
  title,
  value,
  change,
  onUploading,
}: {
  title: string
  value: string
  change: (s: string) => void
  onUploading: (busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function upload(file?: File) {
    if (!file) return
    setBusy(true)
    onUploading(true)
    setError('')
    try {
      const body = new FormData()
      body.append('file', file)
      const data = await api<{ url: string }>('/api/upload', {
        method: 'POST',
        body,
      })
      change(data.url)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
      onUploading(false)
    }
  }
  return (
    <div>
      <label>
        {title}
        <input
          value={value}
          placeholder="Paste an image URL"
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <label className="upload-link">
        <Upload size={14} />
        {busy ? 'Uploading…' : 'Upload image'}
        <input
          aria-label={'Upload ' + title}
          disabled={busy}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => {
            void upload(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {error && <small role="alert">{error}</small>}
    </div>
  )
}
function ItemForm({
  initial,
  save,
  cancel,
}: {
  initial?: Draft
  save: (item: Draft) => void
  cancel?: () => void
}) {
  const [draft, setDraft] = useState(initial ?? blank)
  const [uploading, setUploading] = useState(false)
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '')
  const [error, setError] = useState('')
  const media = parseMediaUrl(draft.mediaUrl || '')
  const change = (
    key: 'imageUrl' | 'mediaUrl' | 'title' | 'subtitle',
    value: string,
  ) =>
    setDraft((prev) => {
      if (
        key === 'mediaUrl' &&
        (!prev.imageUrl ||
          prev.imageUrl === parseMediaUrl(prev.mediaUrl || '')?.thumbnailUrl)
      ) {
        return {
          ...prev,
          mediaUrl: value,
          imageUrl: parseMediaUrl(value)?.thumbnailUrl || null,
        }
      }
      return { ...prev, [key]: value }
    })
  return (
    <form
      className="stack item-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (uploading) return
        try {
          save({
            ...draft,
            ...normalize({ ...draft, tags: tagsFrom(tags) }),
            id: draft.id,
            sourceProvider: draft.sourceProvider,
            sourceExternalId: draft.sourceExternalId,
          })
          setDraft(blank())
          setTags('')
          setError('')
        } catch (err) {
          setError(errorMessage(err))
        }
      }}
    >
      <div className="fields">
        <label>
          Item title
          <input
            required
            maxLength={200}
            value={draft.title}
            placeholder="e.g. One More Time"
            onChange={(e) => change('title', e.target.value)}
          />
        </label>
        <label>
          Subtitle
          <input
            maxLength={300}
            value={draft.subtitle}
            placeholder="Artist, series, or faction"
            onChange={(e) => change('subtitle', e.target.value)}
          />
        </label>
        <ImageField
          onUploading={setUploading}
          title="Item image"
          value={draft.imageUrl || ''}
          change={(s) => change('imageUrl', s)}
        />
        <label>
          Media URL
          <input
            placeholder="YouTube, Spotify, SoundCloud, or audio"
            value={draft.mediaUrl || ''}
            onChange={(e) => change('mediaUrl', e.target.value)}
          />
          {media && (
            <small className="accent">
              {
                {
                  youtube: 'YouTube Embed',
                  spotify:
                    'Spotify ' + (media.cleanUrl.split('/')[3] || 'embed'),
                  soundcloud: 'SoundCloud Embed',
                  audio: 'Audio Preview',
                  link: 'External Link',
                }[media.mediaType]
              }
            </small>
          )}
        </label>
        <label>
          Tags
          <input
            value={tags}
            placeholder="Separate tags with commas"
            onChange={(e) => setTags(e.target.value)}
          />
        </label>
        {media?.thumbnailUrl && draft.imageUrl === media.thumbnailUrl && (
          <div className="row">
            <ItemAvatar title={draft.title} src={media.thumbnailUrl} />
            <small>YouTube thumbnail selected</small>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="btn secondary" disabled={uploading}>
          <Plus />
          {initial ? 'Save item' : 'Add item'}
        </button>
        {cancel && (
          <button className="text-btn" type="button" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

export default function ListBuilder({
  list,
  initialItems = [],
  queryToken,
}: {
  list?: ListInfo
  initialItems?: Item[]
  queryToken?: string
}) {
  const router = useRouter()
  const [token, setToken] = useState(queryToken || '')
  const [credential, setCredential] = useState<string | null>(null)
  const [checking, setChecking] = useState(!!list)
  const [allowed, setAllowed] = useState(!list)
  const [title, setTitle] = useState(list?.title ?? '')
  const [description, setDescription] = useState(list?.description ?? '')
  const [category, setCategory] = useState<ListInfo['category']>(
    list?.category ?? 'custom',
  )
  const [coverUploading, setCoverUploading] = useState(false)
  const [cover, setCover] = useState(list?.coverImage ?? '')
  const [mode, setMode] = useState<ListInfo['defaultMode']>(
    list?.defaultMode ?? 'ford_johnson',
  )
  const [topK, setTopK] = useState(list?.defaultTopK ?? 3)
  const [visible, setVisible] = useState(list?.isPublic ?? true)
  const [items, setItems] = useState<Draft[]>(initialItems)
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [bulk, setBulk] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [success, setSuccess] = useState<{
    slug: string
    editToken: string
  } | null>(null)
  useEffect(() => {
    if (!list) return
    const saved =
      queryToken ||
      createdLists().find((l) => l.slug === list.slug)?.editToken ||
      ''
    setToken(saved)
    setCredential(saved)
  }, [list, queryToken])
  useEffect(() => {
    if (!list || credential === null) return
    const abort = new AbortController()
    if (!credential) {
      setChecking(false)
      return
    }
    setChecking(true)
    setError('')
    api<{ canEdit: boolean }>(
      '/api/lists/' +
        list.slug +
        '?verifyToken=' +
        encodeURIComponent(credential),
      { signal: abort.signal, cache: 'no-store' },
    )
      .then((data) => {
        setAllowed(data.canEdit)
        if (!data.canEdit)
          setError('That edit token did not match this ranker.')
        else
          rememberList({
            slug: list.slug,
            title: list.title,
            editToken: credential,
          })
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorMessage(e))
      })
      .finally(() => {
        if (!abort.signal.aborted) setChecking(false)
      })
    return () => abort.abort()
  }, [list, credential])
  function add(incoming: Draft[]) {
    const keys = new Set(items.map(itemKey))
    const fresh = incoming.filter((i) => {
      const key = itemKey(i)
      if (keys.has(key)) return false
      keys.add(key)
      return true
    })
    if (items.length + fresh.length > 500)
      throw new Error('A ranker can contain up to 500 items.')
    setItems([...items, ...fresh.map((i) => ({ ...i, id: nanoid() }))])
    setNotice(
      fresh.length +
        ' added' +
        (fresh.length < incoming.length
          ? ' · ' + (incoming.length - fresh.length) + ' duplicates skipped'
          : ''),
    )
    setError('')
  }
  function importBulk() {
    try {
      const raw = bulk.trim()
      if (!raw) throw new Error('Paste items first.')
      const rows: unknown = /^[\[{]/.test(raw)
        ? JSON.parse(raw)
        : raw
            .split(/\r?\n/)
            .filter((s) => s.trim())
            .map((line) => {
              const [title, subtitle = '', imageUrl, mediaUrl, tags = ''] = line
                .split('|')
                .map((s) => s.trim())
              return {
                title,
                subtitle,
                imageUrl,
                mediaUrl,
                tags: tagsFrom(tags),
              }
            })
      const data = Array.isArray(rows)
        ? rows
        : rows && typeof rows === 'object' && 'items' in rows
          ? rows.items
          : null
      if (!Array.isArray(data))
        throw new Error(
          'Use a JSON array of items or an object with an items array.',
        )
      add(
        data.map((row, i) => {
          try {
            return normalize(typeof row === 'string' ? { title: row } : row)
          } catch {
            throw new Error(
              'Check the title, tags, or URL on item ' + (i + 1) + '.',
            )
          }
        }),
      )
      setBulk('')
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  function move(index: number, step: number) {
    const next = [...items]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    setItems(next)
  }
  async function publish() {
    setBusy(true)
    setError('')
    try {
      const data = await api<{
        list: ListInfo
        items?: Item[]
        editToken?: string
      }>(list ? '/api/lists/' + list.slug : '/api/lists', {
        method: list ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(list ? { 'x-edit-token': token } : {}),
        },
        body: JSON.stringify({
          title,
          description,
          category,
          coverImage: cover || null,
          defaultMode: mode,
          defaultTopK: mode === 'top_k' ? topK : null,
          isPublic: visible,
          items,
        }),
      })
      const saved = {
        slug: data.list.slug,
        title: data.list.title,
        editToken: data.editToken ?? token,
      }
      rememberList(saved)
      setSuccess(saved)
      if (data.items) setItems(data.items)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  if (!allowed)
    return (
      <div className="narrow page-pad">
        <div className="panel stack">
          <h1>Edit ranker</h1>
          {checking ? (
            <p>Checking edit access…</p>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                setCredential(token.trim())
              }}
            >
              <label>
                Secret edit token
                <input
                  required
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
              <p className="muted">Use the token from your secret edit link.</p>
              <button className="btn primary">Unlock studio</button>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
    )
  return (
    <div className="wrap page-pad">
      <div className="page-intro">
        <div className="eyebrow">
          <Layers3 />
          Creator studio
        </div>
        <h1>{list ? 'Edit your ranker' : 'Create a ranker'}</h1>
        <p className="muted">
          Build your list, choose a ranking mode, and share it.
        </p>
      </div>
      <div className="studio-grid">
        <div className="stack">
          <section className="panel stack">
            <h2>List details</h2>
            <label>
              Title
              <input
                maxLength={120}
                placeholder="Give your ranker a name"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              Description
              <textarea
                maxLength={5000}
                placeholder="What are we ranking?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <div className="fields">
              <label>
                Category
                <select
                  value={category}
                  onChange={(e) =>
                    setCategory(e.target.value as typeof category)
                  }
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <ImageField
                onUploading={setCoverUploading}
                title="Cover image"
                value={cover}
                change={setCover}
              />
              <div className="field-group">
                <div className="label-row">
                  <label htmlFor="default-algorithm">Default algorithm</label>
                  <span className="help-tip">
                    <button
                      type="button"
                      className="help-trigger"
                      aria-label="Explain ranking algorithms"
                    >
                      <HelpCircle size={15} />
                    </button>
                    <span className="help-popover" role="tooltip">
                      {Object.entries(modes).map(([key, label]) => (
                        <span key={key} className="help-item">
                          <strong>{label}</strong>
                          <span>
                            {modeHints[key as keyof typeof modes]}
                          </span>
                        </span>
                      ))}
                    </span>
                  </span>
                </div>
                <select
                  id="default-algorithm"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as typeof mode)}
                >
                  {Object.entries(modes).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
                <small className="muted">{modeHints[mode]}</small>
              </div>
              {mode === 'top_k' && (
                <label>
                  Default Top-K
                  <input
                    type="number"
                    min={3}
                    max={Math.min(25, items.length - 1)}
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                  />
                </label>
              )}
            </div>
            <label className="row switch">
              <Globe2 />
              <span className="grow">
                Public visibility<small>Show this ranker in Explore.</small>
              </span>
              <input
                type="checkbox"
                checked={visible}
                onChange={(e) => setVisible(e.target.checked)}
              />
            </label>
          </section>
          <section className="panel stack">
            <div className="section-head">
              <h2>Add items</h2>
              <button
                className="btn primary compact"
                onClick={() => setImporting(true)}
              >
                <Database />
                Import from API
              </button>
            </div>
            <ItemForm save={(i) => add([i])} />
            <details className="bulk">
              <summary>
                <FileText />
                Bulk text or JSON import
                <ChevronDown />
              </summary>
              <div className="stack">
                <label>
                  One item per line, or a JSON array
                  <textarea
                    rows={5}
                    value={bulk}
                    placeholder="Title | Subtitle | ImageURL | MediaURL | tag1,tag2"
                    onChange={(e) => setBulk(e.target.value)}
                  />
                </label>
                <button className="btn secondary" onClick={importBulk}>
                  Add pasted items
                </button>
              </div>
            </details>
          </section>
        </div>
        <aside className="panel stack item-sidebar">
          <div className="section-head">
            <h2>Added items</h2>
            <span className="badge">{items.length} / 500</span>
          </div>
          <input
            aria-label="Filter added items"
            placeholder="Find an item…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="added-list">
            {items.map((i, index) => {
              if (
                !(i.title + ' ' + i.subtitle)
                  .toLowerCase()
                  .includes(filter.toLowerCase()) &&
                editing !== i.id
              )
                return null
              return editing === i.id ? (
                <ItemForm
                  key={i.id}
                  initial={i}
                  save={(updated) => {
                    setItems(
                      items.map((row) => (row.id === i.id ? updated : row)),
                    )
                    setEditing(null)
                  }}
                  cancel={() => setEditing(null)}
                />
              ) : (
                <div className="added-row" key={i.id}>
                  <div className="row">
                    <ItemAvatar title={i.title} src={i.imageUrl} />
                    <span className="grow">
                      <strong>{i.title}</strong>
                      <small>{i.subtitle}</small>
                    </span>
                  </div>
                  <div className="actions small-tools">
                    <button
                      aria-label={'Move ' + i.title + ' up'}
                      disabled={!index}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      aria-label={'Move ' + i.title + ' down'}
                      disabled={index === items.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown />
                    </button>
                    <button
                      aria-label={'Edit ' + i.title}
                      onClick={() => setEditing(i.id!)}
                    >
                      <Pencil />
                    </button>
                    <button
                      aria-label={'Remove ' + i.title}
                      onClick={() =>
                        setItems(items.filter((row) => row.id !== i.id))
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {!items.length && (
            <p className="muted">Add at least two items to publish.</p>
          )}
          <p role="status" className="muted">
            {notice}
          </p>
          <button
            className="btn primary"
            disabled={
              busy ||
              coverUploading ||
              title.trim().length < 2 ||
              items.length < 2 ||
              (mode === 'top_k' &&
                (!Number.isInteger(topK) ||
                  topK < 3 ||
                  topK > Math.min(25, items.length - 1)))
            }
            onClick={publish}
          >
            <Save />
            {busy ? 'Saving…' : list ? 'Save changes' : 'Publish ranker'}
          </button>
          <small className="muted">
            By publishing, you agree to our{' '}
            <Link className="accent" href="/guidelines">
              Content Guidelines
            </Link>{' '}
            (no illegal content, R18/NSFW, or harassment).
          </small>
          {mode === 'top_k' && (
            <small>
              Top-K requires at least four items and K smaller than the list.
            </small>
          )}
          {error && <p role="alert">{error}</p>}
        </aside>
      </div>
      {importing && (
        <ApiImporterModal
          existing={items}
          onClose={() => setImporting(false)}
          onImport={(rows) => {
            add(rows)
            setImporting(false)
          }}
        />
      )}
      {success && (
        <Modal
          title={list ? 'Changes saved' : 'Your ranker is live'}
          onClose={() => {
            setSuccess(null)
            if (!list) router.replace('/edit/' + success.slug)
          }}
        >
          <div className="stack">
            <p className="row accent">
              <Check />
              Ready to rank
            </p>
            <label>
              Share link
              <input
                readOnly
                value={location.origin + '/r/' + success.slug}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <CopyButton value={'/r/' + success.slug} />
            <label>
              Secret edit link
              <input
                readOnly
                value={
                  location.origin +
                  '/edit/' +
                  success.slug +
                  '?token=' +
                  success.editToken
                }
                onFocus={(e) => e.target.select()}
              />
            </label>
            <small>Anyone with this link can edit your ranker.</small>
            <CopyButton
              value={'/edit/' + success.slug + '?token=' + success.editToken}
            >
              Copy edit link
            </CopyButton>
            <Link className="btn primary" href={'/r/' + success.slug}>
              Start Ranking Now <ArrowRight />
            </Link>
          </div>
        </Modal>
      )}
    </div>
  )
}
