import { readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { uploadsDirectory } from '@/db'
import { enforceRateLimit } from '@/lib/rate-limit'
import { apiError, invalidInput, serverError } from '@/lib/validation'

export const runtime = 'nodejs'

const maxFileSize = 5 * 1024 * 1024
const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const
const mimeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const fileSchema = z.custom<File>((value) => value instanceof Blob && 'name' in value, 'Expected a file')
  .refine((file) => file.size > 0 && file.size <= maxFileSize, 'Image must be between 1 byte and 5 MB')

let uploadQueue = Promise.resolve()

function saveUpload(filename: string, bytes: Buffer): Promise<boolean> {
  const pending = uploadQueue.then(async () => {
    const configuredMb = Number(process.env.MAX_UPLOADS_DIR_MB?.trim() || '500')
    const maxDirBytes = Math.max(10, Number.isFinite(configuredMb) ? configuredMb : 500) * 1024 * 1024
    let totalBytes = bytes.byteLength
    const entries = await readdir(uploadsDirectory, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile()) continue
      try {
        totalBytes += (await stat(join(uploadsDirectory, entry.name))).size
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (totalBytes > maxDirBytes) return false
    }

    await writeFile(join(uploadsDirectory, filename), bytes, { flag: 'wx' })
    return true
  })
  uploadQueue = pending.then(() => undefined, () => undefined)
  return pending
}

function matchesMime(bytes: Buffer, mime: z.infer<typeof mimeSchema>): boolean {
  switch (mime) {
    case 'image/png':
      return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    case 'image/webp':
      return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    case 'image/gif':
      return ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))
  }
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, { bucket: 'upload', limit: 25, windowMs: 15 * 60 * 1000 })
  if (limited) return limited

  if (!/^multipart\/form-data(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return apiError(400, 'Expected multipart form data')
  }
  const contentLength = Number(request.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxFileSize + 64 * 1024) {
    return apiError(400, 'Image must be 5 MB or less')
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return apiError(400, 'Invalid multipart form data')
  }
  const file = fileSchema.safeParse(form.get('file'))
  if (!file.success) return invalidInput(file.error)
  const mime = mimeSchema.safeParse(file.data.type)
  if (!mime.success) return invalidInput(mime.error)
  const kind = form.get('kind')

  try {
    const bytes = Buffer.from(await file.data.arrayBuffer())
    if (!matchesMime(bytes, mime.data)) return apiError(400, 'File contents do not match the image type')
    const filename = `${kind === 'export' ? 'export-' : ''}${nanoid()}.${extensions[mime.data]}`
    if (!await saveUpload(filename, bytes)) return apiError(507, 'Upload storage limit reached')
    return Response.json({ url: `/api/uploads/${filename}` }, { status: 201 })
  } catch (error) {
    return serverError('save upload', error)
  }
}
