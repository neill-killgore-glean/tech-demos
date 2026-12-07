import type { LineRange } from '@shared/types'

const SECONDS = new Intl.NumberFormat(undefined, {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'narrow',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})
const COUNT = new Intl.NumberFormat()

export function formatDuration(ms: number): string {
  return SECONDS.format(ms / 1000)
}

export function formatCount(value: number): string {
  return COUNT.format(value)
}

/** `1 finding`, `2 findings`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`
}

export function formatLines(lines: LineRange): string {
  return lines.start === lines.end ? `Line ${lines.start}` : `Lines ${lines.start}–${lines.end}`
}

/**
 * Glean returns source URLs and the browser turns them into links, so only
 * web addresses get through. Anything else is shown as plain text.
 */
export function safeHref(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url, window.location.origin)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined
  } catch {
    return undefined
  }
}
