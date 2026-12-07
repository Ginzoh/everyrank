import { open } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { uploadsDirectory } from '@/db'
import { isUploadFilename } from '@/lib/media/parser'
import { apiError, invalidInput, serverError } from '@/lib/validation'

export const runtime = 'nodejs'

const filenameSchema = z.string().max(255).refine(isUploadFilename, 'Invalid upload filename')
const contentTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
}

export async function GET(_request: Request, { params }: { params: Promise<{ filename: string }> }) {
  const filename = filenameSchema.safeParse((await params).filename)
  if (!filename.success) return invalidInput(filename.error)

  try {
    const file = await open(join(uploadsDirectory, filename.data), 'r')
    try {
      const stats = await file.stat()
      if (!stats.isFile()) {
        await file.close()
        return apiError(404, 'Image not found')
      }
      const body = Readable.toWeb(file.createReadStream()) as ReadableStream<Uint8Array>
      return new Response(body, {
        headers: {
          'Content-Type': contentTypes[extname(filename.data)],
          'Content-Length': String(stats.size),
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch (error) {
      await file.close().catch(() => undefined)
      throw error
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return apiError(404, 'Image not found')
    return serverError('read upload', error)
  }
}
