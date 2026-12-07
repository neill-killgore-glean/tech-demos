import type { Severity } from '@shared/types'
import { cn } from '@/lib/utils'
import { SEVERITY_LABELS } from './severity'

/** The label carries the meaning; the color only repeats it. */
const STYLES: Record<Severity, string> = {
  critical: 'border-transparent bg-red-700 text-white dark:bg-red-600',
  high: 'border-orange-300 bg-orange-100 text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100',
  medium: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100',
  low: 'border-border bg-muted text-foreground',
}

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-xs font-semibold tracking-wide uppercase',
        STYLES[severity],
        className,
      )}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  )
}
