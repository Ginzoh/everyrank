import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import * as schema from './schema'
import { seedStarterLists } from './seed'

const url = process.env.DATABASE_URL || 'file:./data/everyrank.db'
export const uploadsDirectory = resolve(process.env.UPLOADS_DIR || 'data/uploads')
mkdirSync(uploadsDirectory, { recursive: true })

const local = url.startsWith('file:')
const localFile = local && !/^file::memory:(?:\?|$)/.test(url)
if (localFile) {
  const filePath = url.slice('file:'.length).split(/[?#]/, 1)[0].replace(/^\/\/localhost(?=\/)/i, '')
  const normalizedPath = decodeURIComponent(filePath).replace(/^\/{1,3}([A-Za-z]:[\\/])/, '$1')
  mkdirSync(dirname(normalizedPath), { recursive: true })
}

const client = createClient({ url })
export const db = drizzle(client, { schema })

const tables = [
  `CREATE TABLE IF NOT EXISTS ranking_lists (
    id TEXT PRIMARY KEY NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'custom',
    cover_image TEXT,
    edit_token_hash TEXT NOT NULL,
    default_mode TEXT NOT NULL DEFAULT 'ford_johnson',
    default_top_k INTEGER,
    plays_count INTEGER NOT NULL DEFAULT 0,
    is_public INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ranking_items (
    id TEXT PRIMARY KEY NOT NULL,
    list_id TEXT NOT NULL REFERENCES ranking_lists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    image_url TEXT,
    media_type TEXT NOT NULL DEFAULT 'none',
    media_url TEXT,
    source_provider TEXT,
    source_external_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ranking_results (
    id TEXT PRIMARY KEY NOT NULL,
    list_id TEXT NOT NULL REFERENCES ranking_lists(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL DEFAULT 'Anonymous',
    algorithm TEXT NOT NULL,
    comparisons_count INTEGER NOT NULL,
    ranked_items TEXT NOT NULL,
    unranked_ids TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS ranking_items_list_position_idx ON ranking_items(list_id, position)',
  'CREATE INDEX IF NOT EXISTS ranking_results_list_idx ON ranking_results(list_id)',
]

async function initialize() {
  await client.execute('PRAGMA foreign_keys = ON')
  if (localFile) await client.execute('PRAGMA journal_mode = WAL')
  for (const statement of tables) await client.execute(statement)
  await seedStarterLists(db)
}

let ready: Promise<void> | undefined
let writeQueue = Promise.resolve()

async function retryBusy<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const code = (error as { code?: string } | null)?.code
      if (!local || !code?.startsWith('SQLITE_BUSY') || attempt >= 6) throw error
      await delay(10 * 2 ** attempt + Math.random() * 10)
    }
  }
}

type WriteTransaction<T> = (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>

export function writeTransaction<T>(operation: WriteTransaction<T>): Promise<T> {
  if (!local) return db.transaction(operation)
  // SQLite allows one writer at a time. Queue in-process writes and retry locks held by other processes.
  const pending = writeQueue.then(() => retryBusy(() => db.transaction(operation)))
  writeQueue = pending.then(() => undefined, () => undefined)
  return pending
}

export function ensureDbReady(): Promise<void> {
  ready ??= retryBusy(initialize).catch((error: unknown) => {
    ready = undefined
    throw error
  })
  return ready
}
