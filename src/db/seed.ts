import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import * as schema from './schema'
import { rankingItems, rankingLists } from './schema'
import { pokemonArtwork } from '../lib/importers/pokeapi'

type SeedItem = Pick<typeof rankingItems.$inferInsert, 'title' | 'subtitle' | 'tags' | 'imageUrl' | 'mediaType' | 'mediaUrl'>

function illustratedCard(title: string, index: number): string {
  const hue = (index * 47 + 230) % 360
  const initials = title.split(' ').map((word) => word[0]).slice(0, 3).join('').replace(/[^\p{L}\p{N}]/gu, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640">
    <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="hsl(${hue},70%,23%)"/>
    <stop offset="1" stop-color="hsl(${(hue + 55) % 360},75%,50%)"/></linearGradient></defs>
    <rect width="640" height="640" fill="url(#g)"/><circle cx="505" cy="135" r="220" fill="white" opacity=".12"/>
    <circle cx="70" cy="590" r="230" fill="white" opacity=".08"/>
    <text x="320" y="350" fill="white" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="134">${initials}</text>
  </svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function illustratedItems(entries: Array<[string, string, ...string[]]>, offset = 0): SeedItem[] {
  return entries.map(([title, subtitle, ...tags], index) => ({
    title, subtitle, tags, imageUrl: illustratedCard(title, offset + index),
  }))
}

const anime = illustratedItems([
  ['Monkey D. Luffy', 'One Piece', 'Shonen', 'Classic'],
  ['Goku', 'Dragon Ball', 'Shonen', 'Classic'],
  ['Naruto Uzumaki', 'Naruto', 'Shonen', 'Classic'],
  ['Ichigo Kurosaki', 'Bleach', 'Shonen', 'Classic'],
  ['Edward Elric', 'Fullmetal Alchemist: Brotherhood', 'Shonen', 'Classic'],
  ['Gon Freecss', 'Hunter × Hunter', 'Shonen', 'Classic'],
  ['Spike Spiegel', 'Cowboy Bebop', 'Classic', 'Sci-Fi'],
  ['Guts', 'Berserk', 'Seinen', 'Classic'],
  ['Thorfinn', 'Vinland Saga', 'Seinen', 'Modern'],
  ['Frieren', 'Frieren: Beyond Journey’s End', 'Shonen', 'Modern'],
  ['Denji', 'Chainsaw Man', 'Shonen', 'Modern'],
  ['Violet Evergarden', 'Violet Evergarden', 'Modern', 'Drama'],
])

const pokemon: Array<[number, string, ...string[]]> = [
  [1, 'Bulbasaur', 'Grass', 'Poison', 'Starter'],
  [3, 'Venusaur', 'Grass', 'Poison'],
  [4, 'Charmander', 'Fire', 'Starter'],
  [6, 'Charizard', 'Fire', 'Flying'],
  [7, 'Squirtle', 'Water', 'Starter'],
  [9, 'Blastoise', 'Water'],
  [25, 'Pikachu', 'Electric'],
  [144, 'Articuno', 'Ice', 'Flying', 'Legendary'],
  [145, 'Zapdos', 'Electric', 'Flying', 'Legendary'],
  [146, 'Moltres', 'Fire', 'Flying', 'Legendary'],
  [150, 'Mewtwo', 'Psychic', 'Legendary'],
  [151, 'Mew', 'Psychic', 'Mythical'],
]

const worlds = illustratedItems([
  ['Middle-earth', 'The Lord of the Rings', 'Fantasy', 'Movies'],
  ['Arrakis', 'Dune', 'Sci-Fi', 'Movies'],
  ['Pandora', 'Avatar', 'Sci-Fi', 'Movies'],
  ['Hyrule', 'The Legend of Zelda', 'Fantasy', 'Games'],
  ['The Mushroom Kingdom', 'Super Mario', 'Fantasy', 'Games'],
  ['The Pokémon World', 'Pokémon', 'Fantasy', 'Anime', 'Games'],
  ['The Grand Line', 'One Piece', 'Fantasy', 'Anime'],
  ['Night City', 'Cyberpunk 2077', 'Sci-Fi', 'Games'],
  ['The Matrix', 'The Matrix', 'Sci-Fi', 'Movies'],
  ['The Four Nations', 'Avatar: The Last Airbender', 'Fantasy', 'Animation'],
], 12)

const tracks = illustratedItems([
  ['One-Winged Angel', 'Nobuo Uematsu · Final Fantasy VII', 'Orchestral', 'RPG'],
  ['Corridors of Time', 'Yasunori Mitsuda · Chrono Trigger', 'Ambient', 'RPG'],
  ['Dire, Dire Docks', 'Koji Kondo · Super Mario 64', 'Ambient', 'Platformer'],
  ['Aquatic Ambience', 'David Wise · Donkey Kong Country', 'Ambient', 'Platformer'],
  ['Stickerbush Symphony', 'David Wise · Donkey Kong Country 2', 'Ambient', 'Platformer'],
  ['To Zanarkand', 'Nobuo Uematsu · Final Fantasy X', 'Piano', 'RPG'],
  ['Still Alive', 'Jonathan Coulton · Portal', 'Vocal', 'Puzzle'],
  ['Baba Yetu', 'Christopher Tin · Civilization IV', 'Choral', 'Strategy'],
], 22)

const starters: Array<{
  slug: string
  title: string
  description: string
  category: typeof rankingLists.$inferInsert.category
  items: SeedItem[]
}> = [
  {
    slug: 'iconic-anime-protagonists', title: 'Iconic Anime Protagonists', category: 'anime',
    description: 'Rank twelve leads from classic and modern anime, from Goku to Frieren.',
    items: anime,
  },
  {
    slug: 'gen1-iconic-pokemon', title: 'Gen 1 Starter & Legendary Pokémon', category: 'games',
    description: 'Rank Kanto starters, their final evolutions, legendary birds, and more.',
    items: pokemon.map(([id, title, ...tags]) => ({
      title, subtitle: `#${String(id).padStart(3, '0')} · Gen 1`, tags, imageUrl: pokemonArtwork(id),
    })),
  },
  {
    slug: 'greatest-fictional-worlds', title: 'Greatest Sci-Fi & Fantasy Worlds', category: 'movies',
    description: 'Pick your favorite settings from science fiction and fantasy across movies, games, and animation.',
    items: worlds,
  },
  {
    slug: 'iconic-video-game-soundtracks', title: 'Essential Music Tracks Demo', category: 'music',
    description: 'Rank eight memorable tracks from classic video games.',
    items: tracks.map((track, index) => {
      const videoId = ({ 0: 't7wJ8pE2qKU', 1: 'BXo3DrXHY8w', 3: 'LDvKwSVuUGA', 5: 'h-0G_FI61a8' } as Record<number, string>)[index]
      return videoId ? { ...track, mediaType: 'youtube', mediaUrl: `https://www.youtube-nocookie.com/embed/${videoId}` } : track
    }),
  },
]

export async function seedStarterLists(db: LibSQLDatabase<typeof schema>): Promise<void> {
  if ((await db.select({ id: rankingLists.id }).from(rankingLists).limit(1)).length) return

  await db.transaction(async (tx) => {
    if ((await tx.select({ id: rankingLists.id }).from(rankingLists).limit(1)).length) return
    const now = new Date()
    for (const { items, ...starter } of starters) {
      const listId = nanoid()
      await tx.insert(rankingLists).values({
        ...starter, id: listId, coverImage: items[0].imageUrl,
        editTokenHash: createHash('sha256').update(nanoid(24)).digest('hex'),
        createdAt: now, updatedAt: now,
      })
      await tx.insert(rankingItems).values(items.map((item, position) => ({ ...item, id: nanoid(), listId, position })))
    }
  })
}
