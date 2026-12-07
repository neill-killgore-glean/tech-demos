import type { Citation } from '@shared/types'
import { ExternalLink } from 'lucide-react'
import { safeHref } from '@/lib/format'
import { cn } from '@/lib/utils'

function SourceTitle({ source }: { source: Citation }) {
  const href = safeHref(source.url)
  if (!href) return <span>{source.title}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="rounded-sm underline decoration-foreground/30 underline-offset-3 hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {source.title}
      <ExternalLink aria-hidden="true" className="ml-1 inline size-3 align-baseline text-muted-foreground" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

export function SourceList({ sources, className }: { sources: Citation[]; className?: string }) {
  return (
    <ol className={cn('space-y-1 text-sm', className)}>
      {sources.map((source, index) => (
        <li key={source.key} className="flex gap-2">
          <span className="w-4 shrink-0 text-right text-muted-foreground tabular-nums">{index + 1}.</span>
          <span className="min-w-0 break-words">
            <SourceTitle source={source} />
            {source.datasource ? (
              <span className="ml-2 text-xs text-muted-foreground">{source.datasource}</span>
            ) : null}
            {source.sample ? (
              <span className="ml-2 rounded-sm border border-dashed px-1 py-px text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase">
                Sample
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ol>
  )
}
