import type { MarkerType, TimelineEvent, ToolEvent } from '@shared/types'
import { Check, ChevronRight, CornerDownRight, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatDuration, formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const WARN = 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'

function Flag({ label, why, tone = 'warn' }: { label: string; why: string; tone?: 'warn' | 'error' | 'muted' }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant={tone === 'error' ? 'destructive' : 'outline'}
          className={cn('cursor-help', tone === 'warn' && WARN, tone === 'muted' && 'text-muted-foreground')}
        >
          {label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{why}</TooltipContent>
    </Tooltip>
  )
}

function Row({
  event,
  highlighted,
  who,
  flags,
  children,
}: {
  event: TimelineEvent
  highlighted: boolean
  who: string
  flags?: ReactNode
  children: ReactNode
}) {
  return (
    <li
      id={`event-${event.id}`}
      className={cn(
        'grid scroll-mt-28 grid-cols-[5.5rem_1fr] gap-x-3 rounded-lg px-2 py-2 transition-colors',
        event.offBranch && 'opacity-60',
        highlighted && 'bg-amber-100/70 dark:bg-amber-950/60',
      )}
    >
      <div className="pt-0.5 text-right text-xs leading-5 whitespace-nowrap text-muted-foreground">
        <div className="font-mono">e{event.ordinal}</div>
        <div>{formatTime(event.timestamp)}</div>
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{who}</span>
          {flags}
          {event.offBranch && (
            <Flag
              label="Abandoned branch"
              tone="muted"
              why="The user rewound the session past this point. It is in the log but not in the conversation Pi continued."
            />
          )}
        </div>
        {children}
      </div>
    </li>
  )
}

function Output({ text, error }: { text: string; error?: boolean }) {
  return (
    <pre
      className={cn(
        'max-h-72 overflow-auto rounded-md border bg-muted/50 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap',
        error && 'border-destructive/30 bg-destructive/5',
      )}
    >
      {text || '(no output)'}
    </pre>
  )
}

function ToolBody({ event }: { event: ToolEvent }) {
  const [open, setOpen] = useState(false)
  const failed = event.result?.isError === true
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-left hover:bg-muted"
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        <span className="shrink-0 font-mono text-xs font-semibold">{event.toolName}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{event.summary}</span>
        {event.result?.durationMs !== undefined && (
          <span className="shrink-0 text-xs text-muted-foreground">{formatDuration(event.result.durationMs)}</span>
        )}
        {event.result &&
          (failed ? (
            <X className="size-4 shrink-0 text-destructive" aria-label="failed" />
          ) : (
            <Check className="size-4 shrink-0 text-emerald-600" aria-label="succeeded" />
          ))}
      </button>
      {failed && !open && event.result && (
        <p className="mt-1 flex gap-1.5 pl-1 font-mono text-xs text-destructive">
          <CornerDownRight className="mt-0.5 size-3 shrink-0" />
          <span className="line-clamp-3 whitespace-pre-wrap">{event.result.text.trim()}</span>
        </p>
      )}
      {open && (
        <div className="mt-1.5 space-y-1.5">
          {event.args && <Output text={event.args} />}
          {event.result ? <Output text={event.result.text} error={failed} /> : <p className="text-xs text-muted-foreground">No result recorded.</p>}
        </div>
      )}
    </div>
  )
}

function markerLabel(marker: MarkerType): string {
  switch (marker) {
    case 'model_change':
      return 'Model'
    case 'thinking_level_change':
      return 'Thinking level'
    case 'compaction':
      return 'Context compacted'
    case 'branch_summary':
      return 'Rewound; summary of the abandoned branch'
    case 'session_name':
      return 'Session named'
    case 'label':
      return 'Label'
    case 'custom':
      return 'Extension entry'
    default: {
      const unknown: never = marker
      return unknown
    }
  }
}

export function EventRow({ event, highlighted }: { event: TimelineEvent; highlighted: boolean }) {
  switch (event.kind) {
    case 'prompt':
      return (
        <Row
          event={event}
          highlighted={highlighted}
          who="You"
          flags={
            event.correction && (
              <Flag
                label="Correction"
                why={
                  event.correction.reason === 'after-abort'
                    ? 'Flagged because this prompt follows a turn you interrupted.'
                    : `Flagged by phrasing: "${event.correction.matched}". A pattern match, so it can be wrong.`
                }
              />
            )
          }
        >
          <p className={cn('rounded-lg border bg-card px-3 py-2 text-sm whitespace-pre-wrap', event.correction && WARN)}>
            {event.text}
          </p>
        </Row>
      )
    case 'assistant':
      return (
        <Row
          event={event}
          highlighted={highlighted}
          who="Pi"
          flags={
            <>
              {event.stopReason === 'aborted' && (
                <Flag label="Interrupted" why="You stopped this turn before it finished." />
              )}
              {event.stopReason === 'error' && (
                <Flag label="Provider error" tone="error" why={event.errorMessage ?? 'The model request failed.'} />
              )}
              {event.retryOfError && (
                <Flag label="Retry" why="The model request was repeated after the provider error above." />
              )}
            </>
          }
        >
          <p className="text-sm whitespace-pre-wrap text-foreground/80">
            {event.text || event.errorMessage || '(no text)'}
          </p>
        </Row>
      )
    case 'tool':
      return (
        <Row
          event={event}
          highlighted={highlighted}
          who="Tool call"
          flags={
            event.retry && (
              <Flag
                label={`Retry of e${event.retry.ofOrdinal}`}
                why={
                  event.toolName === 'bash'
                    ? `Flagged because e${event.retry.ofOrdinal} failed and this runs a matching command. Package runners such as npm and bun count as the same word.`
                    : `Flagged because e${event.retry.ofOrdinal} failed and this call targets the same file.`
                }
              />
            )
          }
        >
          <ToolBody event={event} />
        </Row>
      )
    case 'bash':
      return (
        <Row event={event} highlighted={highlighted} who="You ran">
          <Output text={`$ ${event.command}\n${event.output}`} error={event.exitCode !== 0 && event.exitCode !== null} />
        </Row>
      )
    case 'marker':
      return (
        <Row event={event} highlighted={highlighted} who={markerLabel(event.marker)}>
          <p className="text-xs text-muted-foreground">{event.text}</p>
        </Row>
      )
    default: {
      const unknown: never = event
      return unknown
    }
  }
}
