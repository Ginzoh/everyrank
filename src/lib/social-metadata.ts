import type { Metadata } from 'next'
import { headers } from 'next/headers'

async function getMetadataBase(): Promise<URL> {
  const { NEXT_PUBLIC_SITE_URL: siteUrl } = process.env
  const configured = siteUrl && URL.canParse(siteUrl) ? new URL(siteUrl) : null
  if (configured?.protocol === 'http:' || configured?.protocol === 'https:') return configured

  const request = await headers()
  const host = request.get('host') || 'localhost:3000'
  const forwardedProtocol = request.get('x-forwarded-proto')?.split(',', 1)[0].trim()
  const protocol = forwardedProtocol === 'https' || forwardedProtocol === 'http'
    ? forwardedProtocol
    : /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https'
  return new URL(protocol + '://' + host)
}

export async function socialMetadata(
  title: string,
  description: string,
  cover: string | null,
  slug: string,
): Promise<Metadata> {
  const image = !cover || cover.startsWith('data:image/svg+xml,')
    ? '/r/' + slug + '/cover'
    : cover
  return {
    metadataBase: await getMetadataBase(),
    title,
    description,
    openGraph: { title, description, images: [image], siteName: 'EveryRank' },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  }
}
