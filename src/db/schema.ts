import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const categories = ['anime', 'music', 'games', 'movies', 'tv', 'custom'] as const
export const rankingModes = ['ford_johnson', 'merge_ties', 'top_k'] as const

export const rankingLists = sqliteTable('ranking_lists', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  category: text('category', { enum: categories }).notNull().default('custom'),
  coverImage: text('cover_image'),
  editTokenHash: text('edit_token_hash').notNull(),
  defaultMode: text('default_mode', { enum: rankingModes }).notNull().default('ford_johnson'),
  defaultTopK: integer('default_top_k'),
  playsCount: integer('plays_count').notNull().default(0),
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const publicRankingListColumns = {
  id: rankingLists.id,
  slug: rankingLists.slug,
  title: rankingLists.title,
  description: rankingLists.description,
  category: rankingLists.category,
  coverImage: rankingLists.coverImage,
  defaultMode: rankingLists.defaultMode,
  defaultTopK: rankingLists.defaultTopK,
  playsCount: rankingLists.playsCount,
  isPublic: rankingLists.isPublic,
  createdAt: rankingLists.createdAt,
  updatedAt: rankingLists.updatedAt,
}

export const rankingItems = sqliteTable('ranking_items', {
  id: text('id').primaryKey(),
  listId: text('list_id').notNull().references(() => rankingLists.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  title: text('title').notNull(),
  subtitle: text('subtitle').notNull().default(''),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
  imageUrl: text('image_url'),
  mediaType: text('media_type', { enum: ['none', 'audio', 'youtube', 'spotify', 'soundcloud', 'link'] }).notNull().default('none'),
  mediaUrl: text('media_url'),
  sourceProvider: text('source_provider'),
  sourceExternalId: text('source_external_id'),
}, (table) => [index('ranking_items_list_position_idx').on(table.listId, table.position)])

export const rankingResults = sqliteTable('ranking_results', {
  id: text('id').primaryKey(),
  listId: text('list_id').notNull().references(() => rankingLists.id, { onDelete: 'cascade' }),
  authorName: text('author_name').notNull().default('Anonymous'),
  algorithm: text('algorithm', { enum: rankingModes }).notNull(),
  comparisonsCount: integer('comparisons_count').notNull(),
  rankedItems: text('ranked_items', { mode: 'json' }).$type<Array<{ rank: number; itemIds: string[] }>>().notNull(),
  unrankedIds: text('unranked_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, (table) => [index('ranking_results_list_idx').on(table.listId)])
