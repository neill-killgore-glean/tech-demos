import { MAX_SNIPPET_CHARS } from '@shared/types'
import { LoaderCircle, Play, Square } from 'lucide-react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount, plural } from '@/lib/format'
import { cn } from '@/lib/utils'

interface SnippetFormProps {
  code: string
  onCodeChange: (code: string) => void
  onLoadSample: () => void
  onRun: () => void
  onStop: () => void
  running: boolean
  /** Why the snippet cannot be reviewed as it stands, with what to do about it. */
  problem: string | null
  textareaRef: RefObject<HTMLTextAreaElement | null>
  className?: string
}

export function SnippetForm({
  code,
  onCodeChange,
  onLoadSample,
  onRun,
  onStop,
  running,
  problem,
  textareaRef,
  className,
}: SnippetFormProps) {
  const lineCount = code.split('\n').length
  const tooLong = code.length > MAX_SNIPPET_CHARS

  function submit(event: FormEvent) {
    event.preventDefault()
    onRun()
  }

  function runOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      onRun()
    }
  }

  return (
    <section
      aria-labelledby="snippet-heading"
      className={cn('flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card', className)}
    >
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id="snippet-heading" className="text-sm font-semibold">
            Snippet
          </h2>
          <p className="text-xs text-muted-foreground">Both lanes review the same code.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onLoadSample}>
          Load Buggy Sample
        </Button>
      </header>

      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
        <label htmlFor="snippet" className="sr-only">
          TypeScript to review
        </label>
        {/*
          The gutter and the textarea share one scroller, so the line numbers stay aligned.
          Where `field-sizing` is supported the textarea grows with its longest line and this
          scroller handles both directions; elsewhere the textarea scrolls sideways itself.
        */}
        <div className="flex min-h-0 flex-1 overflow-auto overscroll-contain font-mono text-[0.8125rem] leading-5 focus-within:ring-3 focus-within:ring-ring/50 focus-within:ring-inset">
          <div
            aria-hidden="true"
            className="sticky left-0 z-1 shrink-0 border-r bg-muted py-3 pr-2 pl-3 text-right text-muted-foreground tabular-nums select-none"
          >
            {Array.from({ length: lineCount }, (_, index) => (
              <div key={index}>{index + 1}</div>
            ))}
          </div>
          <textarea
            ref={textareaRef}
            id="snippet"
            name="snippet"
            value={code}
            onChange={(event) => onCodeChange(event.target.value)}
            onKeyDown={runOnShortcut}
            rows={Math.max(lineCount, 12)}
            wrap="off"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            translate="no"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'snippet-problem snippet-hint' : 'snippet-hint'}
            placeholder="Paste TypeScript here, or load the buggy sample…"
            className="field-sizing-content min-h-full shrink-0 grow basis-auto resize-none overflow-x-auto overflow-y-hidden bg-transparent px-3 py-3 whitespace-pre outline-none placeholder:font-sans placeholder:text-muted-foreground"
          />
        </div>

        <div className="space-y-2 border-t px-4 py-3">
          {problem ? (
            <p id="snippet-problem" role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={running}>
                {running ? (
                  <LoaderCircle aria-hidden="true" data-icon="inline-start" className="motion-safe:animate-spin" />
                ) : (
                  <Play aria-hidden="true" data-icon="inline-start" />
                )}
                {running ? 'Reviewing…' : 'Run Review'}
              </Button>
              {running ? (
                <Button type="button" variant="outline" onClick={onStop}>
                  <Square aria-hidden="true" data-icon="inline-start" />
                  Stop Review
                </Button>
              ) : null}
            </div>
            <p id="snippet-hint" className="text-xs text-muted-foreground tabular-nums">
              <span className={cn(tooLong && 'font-medium text-destructive')}>
                {plural(lineCount, 'line')} · {formatCount(code.length)} of {formatCount(MAX_SNIPPET_CHARS)}{' '}
                characters
              </span>
              <span className="hidden sm:inline">
                {' · '}
                <kbd className="font-sans">Ctrl</kbd> or <kbd className="font-sans">⌘</kbd> +{' '}
                <kbd className="font-sans">Enter</kbd> runs
              </span>
            </p>
          </div>
        </div>
      </form>
    </section>
  )
}
