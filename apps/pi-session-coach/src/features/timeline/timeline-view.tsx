import type { SessionDetail, TimelineEvent } from '@shared/types'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCost, formatDay, formatDuration, formatTokens } from '@/lib/format'
import { EventRow } from './event-row'

type Filter = 'all' | 'prompts' | 'tools' | 'retries' | 'corrections' | 'errors'

const FILTERS: { id: Filter; label: string; test: (event: TimelineEvent) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'prompts', label: 'Prompts', test: (event) => event.kind === 'prompt' },
  { id: 'tools', label: 'Tool calls', test: (event) => event.kind === 'tool' },
  {
    id: 'retries',
    label: 'Retries',
    test: (event) => (event.kind === 'tool' && !!event.retry) || (event.kind === 'assistant' && !!event.retryOfError),
  },
  { id: 'corrections', label: 'Corrections', test: (event) => event.kind === 'prompt' && !!event.correction },
  {
    id: 'errors',
    label: 'Failures',
    test: (event) =>
      (event.kind === 'tool' && event.result?.isError === true) ||
      (event.kind === 'assistant' && (event.stopReason === 'error' || event.stopReason === 'aborted')),
  },
]

interface Props {
  session: SessionDetail
  /** Event to scroll to and highlight, set when arriving from a coach excerpt. */
  focusEventId: string | undefined
}

export function TimelineView({ session, focusEventId }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const focused = session.events.some((event) => event.id === focusEventId) ? focusEventId : undefined

  useEffect(() => {
    if (!focused) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(`event-${focused}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [focused, session.id])

  const active = FILTERS.find((candidate) => candidate.id === filter) ?? FILTERS[0]
  const visible = session.events.filter(active.test)
  const { stats } = session

  return (
    <div>
      <header className="sticky top-0 z-10 border-b bg-background/95 px-6 pt-4 pb-3 backdrop-blur">
        <h2 className="text-lg font-semibold">{session.name}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <span className="font-mono">{session.cwd}</span>
          {' · '}
          {formatDay(session.startedAt)}
          {' · '}
          {formatDuration(stats.durationMs)}
          {' · '}
          {formatTokens(stats.totalTokens)} tokens
          {' · '}
          {formatCost(stats.costUsd)}
          {stats.models.length > 0 && ` · ${stats.models.join(', ')}`}
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter events">
          {FILTERS.map((candidate) => (
            <Button
              key={candidate.id}
              size="sm"
              variant={candidate.id === filter ? 'default' : 'outline'}
              aria-pressed={candidate.id === filter}
              onClick={() => setFilter(candidate.id)}
            >
              {candidate.label}
              <span className="tabular-nums opacity-60">{session.events.filter(candidate.test).length}</span>
            </Button>
          ))}
        </div>
      </header>
      <ol className="space-y-0.5 px-4 py-3">
        {visible.map((event) => (
          <EventRow key={event.id} event={event} highlighted={event.id === focused} />
        ))}
      </ol>
      {visible.length === 0 && (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          No {active.label.toLowerCase()} in this session.
        </p>
      )}
      <p className="px-6 pb-6 text-xs text-muted-foreground">
        Retry and Correction flags are pattern matches over the log, not judgments by a model. Hover a flag to see why
        it was raised.
      </p>
    </div>
  )
}
