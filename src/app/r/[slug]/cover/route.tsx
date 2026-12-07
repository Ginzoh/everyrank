import { ImageResponse } from 'next/og'
import { readList } from '@/lib/list-data'

export const dynamic = 'force-dynamic'

const imageSize = { width: 1200, height: 630 }
const svgPrefix = 'data:image/svg+xml,'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const data = await readList((await params).slug)
  if (!data) return new Response(null, { status: 404 })

  const { category, coverImage, title } = data.list
  if (!coverImage?.startsWith(svgPrefix)) {
    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            padding: 48,
            background: '#080a10',
            color: '#f8fafc',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              width: '100%',
              padding: '42px 56px',
              border: '2px solid #37304f',
              borderRadius: 28,
              background: 'linear-gradient(135deg, #111420 35%, #26223d 100%)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', fontSize: 36, fontWeight: 700, letterSpacing: -1.5 }}>
                <span>Every</span><span style={{ color: '#b8a8ff' }}>Rank</span>
              </div>
              <span style={{
                background: '#332a50', color: '#d8cdff', padding: '8px 18px',
                borderRadius: 10, fontSize: 20, fontWeight: 700, letterSpacing: 2,
              }}>
                {category.toUpperCase()}
              </span>
            </div>
            <span style={{
              fontSize: title.length > 64 ? 58 : 78, lineHeight: 1.1,
              fontWeight: 700, letterSpacing: -2, wordBreak: 'break-word', lineClamp: 3,
            }}>
              {title}
            </span>
            <span style={{ fontSize: 28, color: '#aeb8cc' }}>{`${data.items.length} items to rank`}</span>
          </div>
        </div>
      ),
      imageSize,
    )
  }

  const svg = Buffer.from(
    decodeURIComponent(coverImage.slice(svgPrefix.length)),
  ).toString('base64')
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          background: '#111420',
          color: '#f8fafc',
          padding: 48,
          gap: 42,
        }}
      >
        <img
          src={'data:image/svg+xml;base64,' + svg}
          alt=""
          width={440}
          height={440}
          style={{ borderRadius: 28 }}
        />
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: 580,
            gap: 24,
          }}
        >
          <span style={{ fontSize: 30, color: '#b8a8ff' }}>EveryRank</span>
          <span style={{ fontSize: 58, lineHeight: 1.15 }}>
            {title}
          </span>
        </div>
      </div>
    ),
    imageSize,
  )
}
