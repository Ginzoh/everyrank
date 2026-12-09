import { hue, initials, modes, type Item, type Outcome } from './ui-model'

export type ExportCardLayout = 'top10' | 'top15' | 'top30'

const layoutLimits = { top10: 10, top15: 15, top30: 30 }

export function getExportCardLayout(pickCount: number, layout: ExportCardLayout = 'top15') {
  const visibleCount = Math.min(pickCount, layoutLimits[layout])
  const detailCount = Math.max(0, visibleCount - 3)
  const leftCount = layout === 'top30' && detailCount > 1 ? Math.floor(detailCount / 2) : detailCount
  const rightCount = detailCount - leftCount
  return { visibleCount, leftCount, rightCount, rowCount: Math.max(leftCount, rightCount) }
}

export type RankedPick = {
  rank: number
  tied: boolean
  item: Pick<
    Item,
    'id' | 'title' | 'subtitle' | 'imageUrl' | 'tags' | 'mediaUrl' | 'mediaType'
  >
}
export function rankedPicks(outcome: Outcome, items: Item[]): RankedPick[] {
  const lookup = new Map(items.map((item) => [item.id, item]))
  return outcome.entries.flatMap((group) =>
    group.itemIds.map((id) => ({
      rank: group.rank,
      tied: group.itemIds.length > 1,
      item: lookup.get(id) ?? {
        id,
        title: 'Removed item',
        subtitle: 'No longer in this list',
        imageUrl: null,
        tags: [],
        mediaUrl: null,
        mediaType: 'none' as const,
      },
    })),
  )
}

function resolveTileSrc(url: string): string {
  if (url.startsWith('/') || url.startsWith('data:image/')) return url
  try {
    const parsed = new URL(url, window.location.origin)
    if (parsed.origin === window.location.origin) return parsed.toString()
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return '/api/image-proxy?url=' + encodeURIComponent(parsed.toString())
    }
  } catch {
    return url
  }
  return url
}

// Decode into a disposable tile via our same-origin proxy for external images so CORS never taints the export canvas.
function loadTile(url: string | null): Promise<HTMLCanvasElement | null> {
  if (!url) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    const finish = (tile: HTMLCanvasElement | null) => {
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(tile)
    }
    const timer = window.setTimeout(() => finish(null), 8000)
    img.crossOrigin = 'anonymous'
    img.onerror = () => finish(null)
    img.onload = () => {
      try {
        const tile = document.createElement('canvas')
        tile.width = tile.height = 480
        const ctx = tile.getContext('2d')!
        const side = Math.min(img.naturalWidth, img.naturalHeight)
        const sx = (img.naturalWidth - side) / 2
        // Tall full-body character renders frame near the top (head/face); posters frame upper-center.
        const sy =
          img.naturalHeight > img.naturalWidth * 1.55
            ? (img.naturalHeight - side) * 0.06
            : img.naturalHeight > img.naturalWidth * 1.15
              ? (img.naturalHeight - side) * 0.18
              : (img.naturalHeight - side) / 2
        ctx.drawImage(img, sx, sy, side, side, 0, 0, 480, 480)
        ctx.getImageData(0, 0, 1, 1)
        finish(tile)
      } catch {
        finish(null)
      }
    }
    img.src = resolveTileSrc(url)
  })
}
export async function renderCardBlob(
  title: string,
  outcome: Outcome,
  picks: RankedPick[],
  dark: boolean,
  layout: ExportCardLayout = 'top15',
): Promise<Blob> {
  const { visibleCount, leftCount, rowCount } = getExportCardLayout(picks.length, layout)
  const visible = picks.slice(0, visibleCount)
  const tiles = await Promise.all(visible.map((p) => loadTile(p.item.imageUrl)))
  const canvas = document.createElement('canvas')
  const width = 1200
  const compact = layout === 'top30'
  const rowHeight = compact ? 54 : 62
  const rowStride = compact ? 60 : 70
  const rowsStart = 542
  const contentBottom = rowCount ? rowsStart + (rowCount - 1) * rowStride + rowHeight : visibleCount ? 520 : 205
  const height = contentBottom + 64
  canvas.width = width * 2
  canvas.height = height * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas export is unavailable in this browser.')
  ctx.scale(2, 2)
  const ink = dark ? '#f8fafc' : '#0f172a',
    muted = dark ? '#a7b3c9' : '#475569'
  const card = dark ? '#181d30' : '#ffffff'
  const styles = getComputedStyle(document.documentElement)
  const font = styles.getPropertyValue('--font-ui').trim() || 'system-ui'
  const mono = styles.getPropertyValue('--font-mono').trim() || 'monospace'
  function box(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: string | CanvasGradient,
  ) {
    ctx!.fillStyle = fill
    ctx!.beginPath()
    ctx!.roundRect(x, y, w, h, radius)
    ctx!.fill()
  }
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    maxWidth: number,
    weight = 600,
    face = font,
  ) {
    ctx!.font = weight + ' ' + size + 'px ' + face
    ctx!.fillStyle = color
    let label = value
    if (ctx!.measureText(label).width > maxWidth) {
      while (label.length && ctx!.measureText(label + '…').width > maxWidth)
        label = label.slice(0, -1)
      label += '…'
    }
    ctx!.fillText(label, x, y)
  }
  function avatar(i: number, x: number, y: number, size: number) {
    const name = visible[i].item.title
    const grad = ctx!.createLinearGradient(x, y, x + size, y + size)
    grad.addColorStop(0, 'hsl(' + hue(name) + ' 55% 30%)')
    grad.addColorStop(1, 'hsl(' + ((hue(name) + 52) % 360) + ' 66% 52%)')
    box(x, y, size, size, size * 0.13, grad)
    ctx!.save()
    ctx!.clip()
    if (tiles[i]) ctx!.drawImage(tiles[i]!, x, y, size, size)
    else {
      ctx!.textAlign = 'center'
      text(
        initials(name),
        x + size / 2,
        y + size * 0.63,
        size * 0.4,
        '#fff',
        size,
      )
      ctx!.textAlign = 'left'
    }
    ctx!.restore()
  }
  const bg = ctx.createLinearGradient(0, 0, width, height)
  bg.addColorStop(0, dark ? '#221c40' : '#ebe7ff')
  bg.addColorStop(0.55, dark ? '#0d101c' : '#f5f7fb')
  box(0, 0, width, height, 0, bg)
  box(50, 42, 44, 44, 12, '#6955dc')
  for (const [i, h] of [13, 23, 17].entries())
    box(60 + i * 9, 75 - h, 6, h, 2, '#fff')
  text('EveryRank', 110, 75, 29, ink, 950, 800)
  text(title, 50, 158, 53, ink, 1100, 800)
  text(
    outcome.authorName +
      '  ·  ' +
      modes[outcome.algorithm] +
      '  ·  ' +
      outcome.comparisonsCount +
      ' comparisons',
    52,
    200,
    21,
    muted,
    1095,
  )
  const top = visible.slice(0, 3)
  const order = top.length === 3 ? [1, 0, 2] : top.map((_, i) => i)
  const w = (1100 - 20 * (top.length - 1)) / Math.max(1, top.length)
  order.forEach((i, column) => {
    const p = top[i],
      x = 50 + column * (w + 20),
      y = p.rank === 1 ? 239 : 261
    const medal = ['#F59E0B', '#a8b7cc', '#c78966'][Math.min(3, p.rank) - 1]
    box(x, y, w, 520 - y, 20, card)
    box(x + 16, y + 14, 62, 33, 11, medal)
    text('#' + p.rank, x + 26, y + 38, 21, '#17151d', 48, 800, mono)
    avatar(i, x + (w - 122) / 2, y + 51, 122)
    ctx.textAlign = 'center'
    text(p.item.title, x + w / 2, y + 211, 24, ink, w - 24, 800)
    text(
      p.item.subtitle || (p.tied ? 'Tied rank' : ''),
      x + w / 2,
      y + 241,
      17,
      muted,
      w - 26,
    )
    ctx.textAlign = 'left'
  })
  visible.slice(3).forEach((p, index) => {
    const rightColumn = index >= leftCount
    const x = rightColumn ? 610 : 50
    const y = rowsStart + (rightColumn ? index - leftCount : index) * rowStride
    box(x, y, compact ? 540 : 1100, rowHeight, 12, card)
    if (compact) {
      text('#' + p.rank, x + 14, y + 33, 17, muted, 44, 700, mono)
      avatar(index + 3, x + 64, y + 8, 38)
      text(p.item.title, x + 114, y + (p.item.subtitle ? 23 : 33), 19, ink, 410)
      text(p.item.subtitle, x + 114, y + 43, 14, muted, 410)
    } else {
      text('#' + p.rank, x + 18, y + 39, 20, muted, 60, 700, mono)
      avatar(index + 3, x + 85, y + 8, 46)
      text(p.item.title, x + 151, y + 39, 22, ink, 550)
      text(p.item.subtitle, x + 730, y + 39, 17, muted, 350)
    }
  })
  const more = picks.length - visible.length
  text(
    more > 0 ? '+' + more + ' more ranked' : picks.length + ' ranked',
    52,
    height - 33,
    18,
    muted,
    480,
    650,
    mono,
  )
  ctx.textAlign = 'right'
  text('EveryRank', 1148, height - 33, 20, muted, 250, 800)
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  )
  if (!blob) throw new Error('The browser could not create the PNG.')
  return blob
}

export async function downloadCard(
  title: string,
  slug: string,
  outcome: Outcome,
  picks: RankedPick[],
  dark: boolean,
) {
  const blob = await renderCardBlob(title, outcome, picks, dark)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = slug + '-ranking.png'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
