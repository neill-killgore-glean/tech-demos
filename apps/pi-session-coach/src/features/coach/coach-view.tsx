import type { AgentsMdFile, CoachResult, EngineStatus, Evidence } from '@shared/types'
import { Bot, Loader2, Sparkles, WifiOff } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { plural } from '@/lib/format'
import { AgentsDiffPanel } from './agents-diff-panel'
import { SuggestionCard } from './suggestion-card'

export type CoachState =
  | { status: 'idle' }
  | { status: 'running'; progress: string[] }
  | { status: 'done'; result: CoachResult }
  | { status: 'error'; message: string }

const HEURISTIC_SCOPE =
  'It checks a fixed list of patterns: the wrong package runner, corrections you repeated, edits to files that were not read, near-duplicate prompts, and repeated command sequences. It does not read for meaning.'

function EngineNotice({ result }: { result: CoachResult }) {
  if (result.engine === 'pi') {
    return (
      <Alert>
        <Bot />
        <AlertTitle>Pi agent · {result.model}</AlertTitle>
        <AlertDescription>
          A Pi agent read {plural(result.sessionCount, 'session')} with read-only tools. Every excerpt below is the log
          line it cited, looked up by ref.
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <WifiOff />
      <AlertTitle>Offline heuristic, not a model</AlertTitle>
      <AlertDescription className="text-amber-900 dark:text-amber-200">
        <p>{result.fallbackReason}</p>
        <p>{HEURISTIC_SCOPE}</p>
      </AlertDescription>
    </Alert>
  )
}

interface Props {
  coach: CoachState
  engine: EngineStatus
  sessionCount: number
  onRun: () => void
  agentsMdSource: AgentsMdFile | null
  agentsMd: string
  onAgentsMdChange: (text: string) => void
  excluded: ReadonlySet<string>
  onExcludedChange: (id: string, excluded: boolean) => void
  onOpenEvidence: (evidence: Evidence) => void
}

export function CoachView(props: Props) {
  const { coach, engine, sessionCount, onRun } = props

  if (coach.status === 'idle' || coach.status === 'error') {
    return (
      <div className="mx-auto max-w-xl px-6 py-16 text-center">
        <Sparkles className="mx-auto size-6 text-muted-foreground" />
        <h2 className="mt-3 text-lg font-semibold">Find what you keep repeating</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Coach me reads all {plural(sessionCount, 'loaded session')} and proposes AGENTS.md lines, prompt templates and
          skill stubs, each backed by excerpts from your logs.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {engine.mode === 'pi'
            ? `It will run a Pi agent on ${engine.model}.`
            : `It will use the offline heuristic. ${engine.reason}`}
        </p>
        {coach.status === 'error' && (
          <Alert variant="destructive" className="mt-4 text-left">
            <AlertTitle>Coach run failed</AlertTitle>
            <AlertDescription>{coach.message}</AlertDescription>
          </Alert>
        )}
        <Button className="mt-5" onClick={onRun} disabled={sessionCount === 0}>
          <Sparkles />
          Coach me
        </Button>
      </div>
    )
  }

  if (coach.status === 'running') {
    return (
      <div className="mx-auto max-w-xl px-6 py-16">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="size-4 animate-spin" />
          Reading {plural(sessionCount, 'session')}
        </div>
        <ol className="mt-3 space-y-1 font-mono text-xs text-muted-foreground" aria-live="polite">
          {coach.progress.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ol>
      </div>
    )
  }

  const { result } = coach
  const offered = result.suggestions.filter((suggestion) => suggestion.kind === 'agents-md')
  const included = offered.filter((suggestion) => !props.excluded.has(suggestion.id))
  return (
    <div className="grid gap-6 px-6 py-5 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="space-y-4">
        <EngineNotice result={result} />
        {result.suggestions.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No pattern showed up in at least two sessions. Load more sessions and run it again.
          </p>
        )}
        {result.suggestions.map((suggestion) => (
          <SuggestionCard
            key={suggestion.id}
            suggestion={suggestion}
            included={!props.excluded.has(suggestion.id)}
            onIncludedChange={(isIncluded) => props.onExcludedChange(suggestion.id, !isIncluded)}
            onOpenEvidence={props.onOpenEvidence}
          />
        ))}
        {result.notes.length > 0 && (
          <div className="text-xs text-muted-foreground">
            <h3 className="font-medium tracking-wide uppercase">Not included</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {result.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="xl:sticky xl:top-5 xl:self-start">
        <AgentsDiffPanel
          included={included}
          offered={offered.length}
          source={props.agentsMdSource}
          current={props.agentsMd}
          onCurrentChange={props.onAgentsMdChange}
        />
      </div>
    </div>
  )
}
