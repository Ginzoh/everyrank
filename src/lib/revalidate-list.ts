import { revalidatePath } from 'next/cache'

export function revalidateList(slug: string): void {
  try {
    revalidatePath('/')
    revalidatePath('/r/' + slug)
  } catch {
    // Direct route tests run outside the Next.js request lifecycle.
  }
}
