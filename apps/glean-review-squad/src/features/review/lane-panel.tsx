import { LANES } from '@shared/lanes'
import type { LaneEngine, LaneId } from '@shared/types'
import { Check, Circle, Square, TriangleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { formatDuration, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ENGINES } from './engines'
import { ReviewMarkdown } from './review-markdown'
import type { LanePhase, LaneView } from './review-state'
import { SourceList } from './source-list'
import { uniqueSources } from './sources'

/** How close to the bottom still counts as "following the stream", in pixels. */
const FOLLOW_SLACK = 48

function PhaseIcon({ phase }: { phase: LanePhase }) {
  switch (phase) {
    case 'idle':
      return <Circle aria-hidden="true" className="size-3.5 text-muted-foreground/60" />
    case 'waiting':
    case 'streaming':
      return (
        <span aria-hidden="true" className="flex size-3.5 items-center justify-center">
          <span className="size-2 rounded-full bg-foreground motion-safe:animate-pulse" />
        </span>
      )
    case 'finished':
      return <Check aria-hidden="true" className="size-3.5" />
    case 'failed':
      return <TriangleAlert aria-hidden="true" className="size-3.5 text-destructive" />
    case 'stopped':
      return <Square aria-hidden="true" className="size-3 text-muted-foreground" />
    default: {
      const unknown: never = phase
      throw new Error(`Unknown lane phase: ${String(unknown)}`)
    }
  }
}

function phaseText(lane: LaneView, sourceCount: number): string {
  switch (lane.phase) {
    case 'idle':
      return 'Not started'
    case 'waiting':
      return lane.status || 'Waiting for the first message…'
    case 'streaming':
      return 'Writing findings…'
    case 'finished': {
      if (!lane.stats) return 'Finished'
      const parts = [
        `Finished in ${formatDuration(lane.stats.durationMs)}`,
        plural(lane.stats.messages, 'message'),
        plural(sourceCount, 'source'),
      ]
      return parts.join(' · ')
    }
    case 'failed':
      return lane.stats ? `Failed after ${formatDuration(lane.stats.durationMs)}` : 'Failed'
    case 'stopped':
      return 'Stopped'
    default: {
      const unknown: never = lane.phase
      throw new Error(`Unknown lane phase: ${String(unknown)}`)
    }
  }
}

/** What the body says while the lane has not written anything. */
function emptyText(phase: Exclude<LanePhase, 'failed'>): string {
  switch (phase) {
    case 'idle':
      return 'Findings stream in here when you run a review.'
    case 'waiting':
    case 'streaming':
      return 'No findings yet…'
    case 'finished':
      return 'The lane finished without writing anything.'
    case 'stopped':
      return 'Stopped before any findings arrived.'
    default: {
      const unknown: never = phase
      throw new Error(`Unknown lane phase: ${String(unknown)}`)
    }
  }
}

interface LanePanelProps {
  id: LaneId
  lane: LaneView
  /** The engine the server will use for this lane, known before the first run. */
  plannedEngine: LaneEngine | null
  className?: string
}

export function LanePanel({ id, lane, plannedEngine, className }: LanePanelProps) {
  const copy = LANES[id]
  const engine = lane.engine ?? plannedEngine
  const sources = uniqueSources(lane.citations)
  const headingId = `lane-${id}-heading`

  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  // Keeps the newest text in view, unless the reader has scrolled up to read.
  useEffect(() => {
    const element = scroller.current
    if (element && following.current) element.scrollTop = element.scrollHeight
  }, [lane.text, lane.error])

  useEffect(() => {
    if (lane.phase === 'waiting') following.current = true
  }, [lane.phase])

  return (
    <section
      aria-labelledby={headingId}
      className={cn('flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card', className)}
    >
      <header className="space-y-1.5 border-b px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0">
            <h2 id={headingId} className="text-sm font-semibold">
              {copy.title}
            </h2>
            <p className="text-xs text-muted-foreground">{copy.grounding}</p>
          </div>
          {engine ? (
            <Badge variant={engine === 'replay' ? 'outline' : 'secondary'}>
              {ENGINES[engine].label}
            </Badge>
          ) : null}
        </div>
        {engine ? (
          <p className="truncate text-xs text-muted-foreground">
            {ENGINES[engine].viaIsCode ? (
              <>
                Via{' '}
                <code translate="no" className="font-mono text-[0.6875rem]">
                  {ENGINES[engine].via}
                </code>
              </>
            ) : (
              ENGINES[engine].via
            )}
          </p>
        ) : null}
        <p role="status" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <PhaseIcon phase={lane.phase} />
          <span className="min-w-0 truncate">{phaseText(lane, sources.length)}</span>
        </p>
      </header>

      <div
        ref={scroller}
        role="region"
        aria-label={`${copy.title} findings`}
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_SLACK
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
      >
        {lane.text ? <ReviewMarkdown text={lane.text} /> : null}
        {!lane.text && lane.phase !== 'failed' ? (
          <p className="text-sm text-muted-foreground">{emptyText(lane.phase)}</p>
        ) : null}
        {lane.error ? (
          <Alert variant="destructive" className={cn(lane.text && 'mt-4')}>
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>This Lane Failed</AlertTitle>
            <AlertDescription className="break-words">{lane.error}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {sources.length > 0 ? (
        <footer className="max-h-40 shrink-0 overflow-y-auto border-t bg-muted/40 px-4 py-3">
          <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
            {engine === 'replay' ? 'Cited Sources (Sample Data)' : 'Cited Sources'}
          </h3>
          <SourceList sources={sources} />
        </footer>
      ) : null}
    </section>
  )
}
