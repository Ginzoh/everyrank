import { cachedRequests, type ImporterCollection, type ImporterPlugin } from './types'

const request = cachedRequests()
const types = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy']
const popularTypes = ['fire', 'water', 'grass', 'electric', 'dragon', 'ghost', 'psychic', 'fairy']
const regions = ['Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea']
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX']

const pokemonNames: Record<string, string> = {
  'nidoran-f': 'Nidoran♀', 'nidoran-m': 'Nidoran♂', 'mr-mime': 'Mr. Mime',
  'mr-rime': 'Mr. Rime', 'mime-jr': 'Mime Jr.', 'farfetchd': 'Farfetch’d',
  'sirfetchd': 'Sirfetch’d', 'ho-oh': 'Ho-Oh', 'porygon-z': 'Porygon-Z', 'type-null': 'Type: Null',
}

function titleCase(name: string) {
  return name.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

export function pokemonArtwork(id: number): string {
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`
}

function generationCollection(region: string, index: number): ImporterCollection {
  return { id: `generation:${index + 1}`, title: `Generation ${index + 1} · ${region}`, subtitle: `Gen ${roman[index]}` }
}

function typeCollection(type: string): ImporterCollection {
  return { id: `type:${type}`, title: `${titleCase(type)} Type` }
}

const collectionIdPattern = new RegExp(`^(?:generation:[1-9]|type:(?:${types.join('|')}))$`)
interface PokemonReference { name: string; url: string }

export const pokeapi: ImporterPlugin = {
  id: 'pokeapi',
  name: 'Pokémon',
  description: 'Import Pokémon by generation or type with official artwork.',
  category: 'games',
  badge: 'PokeAPI',
  searchPlaceholder: 'Search for Kanto, Generation 3, or Fire',
  collectionIdPattern,
  async searchCollections(query) {
    const term = query.trim().toLowerCase()
    const generations = regions.map(generationCollection)
    const typeCollections = (term ? types : popularTypes).map(typeCollection)
    return [...generations, ...typeCollections].filter((collection) =>
      [collection.title, collection.subtitle, collection.id]
        .some((value) => value?.toLowerCase().includes(term)),
    )
  },
  async fetchItems(collectionId) {
    if (!collectionIdPattern.test(collectionId)) throw new Error('Invalid Pokémon collection')
    const [kind, value] = collectionId.split(':')
    const data = await request<{ pokemon_species?: PokemonReference[]; pokemon?: Array<{ pokemon: PokemonReference }> }>(
      `https://pokeapi.co/api/v2/${kind}/${value}/`,
    )
    const pokemon = data.pokemon_species ?? data.pokemon?.map((entry) => entry.pokemon)
    if (!pokemon) throw new Error('PokeAPI returned no Pokémon collection')
    const entries = pokemon.flatMap(({ name, url }) => {
      const id = Number(/\/(\d+)\/?$/.exec(url)?.[1])
      return Number.isSafeInteger(id) && id > 0 ? [{ id, name }] : []
    }).sort((a, b) => a.id - b.id)
    return entries.slice(0, 250).map(({ id, name }) => ({
      title: pokemonNames[name] ?? titleCase(name),
      subtitle: kind === 'generation' ? `#${String(id).padStart(3, '0')} · Gen ${value}` : `${titleCase(value)} Type`,
      tags: kind === 'generation' ? [`Gen ${value}`, regions[Number(value) - 1]] : [titleCase(value)],
      imageUrl: pokemonArtwork(id),
      mediaType: 'none',
      mediaUrl: null,
      sourceProvider: 'pokeapi',
      sourceExternalId: String(id),
    }))
  },
}
