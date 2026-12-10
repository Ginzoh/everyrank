'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Database,
  Globe2,
  HelpCircle,
  Layers3,
  Pencil,
  Save,
  Trash2,
} from 'lucide-react'
import { nanoid } from 'nanoid'
import {
  api,
  categories,
  categoryLabels,
  errorMessage,
  itemKey,
  modes,
  type Draft,
  type Item,
  type ListInfo,
} from '@/lib/ui-model'
import { createdLists, rememberList } from '@/lib/local-storage'
import { CopyButton, Modal } from './Controls'
import ApiImporterModal from './ApiImporterModal'
import ItemAvatar from './ItemAvatar'
import ItemEditorForm, { ImageField } from './ItemEditorForm'
import BulkImportPanel from './BulkImportPanel'

const modeHints: Record<keyof typeof modes, string> = {
  ford_johnson:
    'Ford-Johnson sort: finds a full 1..N ranking in the fewest possible comparisons (no ties).',
  merge_ties:
    'Tie-aware merge sort: lets voters mark matchups as equal so favorites can share a rank.',
  top_k:
    'Tournament selection: finds only the Top K favorites from large lists in far fewer clicks.',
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
                    <option key={c} value={c}>{categoryLabels[c]}</option>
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
            <ItemEditorForm save={(i) => add([i])} />
            <BulkImportPanel add={add} onError={setError} />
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
                <ItemEditorForm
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
