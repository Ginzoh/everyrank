'use client'
import { useState } from 'react'
import { ChevronDown, FileText } from 'lucide-react'
import { errorMessage, type Draft } from '@/lib/ui-model'
import { normalizeDraft, tagsFrom } from './ItemEditorForm'

export default function BulkImportPanel({
  add,
  onError,
}: {
  add: (items: Draft[]) => void
  onError: (message: string) => void
}) {
  const [bulk, setBulk] = useState('')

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
            return normalizeDraft(typeof row === 'string' ? { title: row } : row)
          } catch {
            throw new Error(
              'Check the title, tags, or URL on item ' + (i + 1) + '.',
            )
          }
        }),
      )
      setBulk('')
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  return (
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
  )
}
