import type { Citation } from '@shared/types'

/** One entry per cited source, in the order the lane first cited it. */
export function uniqueSources(citations: Citation[]): Citation[] {
  const seen = new Set<string>()
  return citations.filter((citation) => {
    if (seen.has(citation.key)) return false
    seen.add(citation.key)
    return true
  })
}
