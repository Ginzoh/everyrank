'use client'
import { useState } from 'react'
import { Plus, Upload } from 'lucide-react'
import { z } from 'zod'
import { api, errorMessage, type Draft } from '@/lib/ui-model'
import { isSafeMediaUrl, parseMediaUrl } from '@/lib/media/parser'
import ItemAvatar from './ItemAvatar'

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
export const tagsFrom = (s: string) => [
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
export function normalizeDraft(value: unknown): Draft {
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
export function ImageField({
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
export default function ItemEditorForm({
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
            ...normalizeDraft({ ...draft, tags: tagsFrom(tags) }),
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
