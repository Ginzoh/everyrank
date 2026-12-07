import { getImporterMetadata } from '@/lib/importers'

export function GET() {
  return Response.json({ importers: getImporterMetadata() })
}
