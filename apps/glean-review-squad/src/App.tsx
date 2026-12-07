import { isSampleSnippet, SAMPLE_SNIPPET } from '@shared/sample-snippet'
import { type AppConfig, LANE_IDS, type LaneEngine, type LaneId, MAX_SNIPPET_CHARS } from '@shared/types'
import { TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LanePanel } from '@/features/review/lane-panel'
import { ReportView } from '@/features/review/report-view'
import { SnippetForm } from '@/features/review/snippet-form'
import { useReview } from '@/features/review/use-review'
import { formatCount } from '@/lib/format'
import { fetchConfig } from '@/lib/review-stream'

type ConfigState =
  | { status: 'loading' }
  | { status: 'ready'; config: AppConfig }
  | { status: 'failed'; message: string }

/** Says why the snippet cannot be reviewed and what to do, or null when it can. */
function problemWith(code: string, config: AppConfig | null): string | null {
  if (code.trim() === '') return 'Paste some TypeScript or load the buggy sample, then run the review.'
  if (code.length > MAX_SNIPPET_CHARS) {
    return `The snippet is longer than ${formatCount(MAX_SNIPPET_CHARS)} characters. Review a smaller piece.`
  }
  if (config?.mode === 'replay' && !isSampleSnippet(code)) {
    return 'Sample replay can only review the bundled sample. Load the sample, or set GLEAN_API_TOKEN and GLEAN_SERVER_URL and restart to review your own code.'
  }
  return null
}

function ModeBadge({ state }: { state: ConfigState }) {
  switch (state.status) {
    case 'loading':
      return <Badge variant="outline">Checking Setup…</Badge>
    case 'failed':
      return <Badge variant="destructive">API Unreachable</Badge>
    case 'ready':
      return state.config.mode === 'replay' ? (
        <Badge variant="outline">Sample Replay</Badge>
      ) : (
        <Badge variant="secondary" translate="no">
          Glean · {state.config.gleanHost}
        </Badge>
      )
    default: {
      const unknown: never = state
      throw new Error(`Unknown config state: ${JSON.stringify(unknown)}`)
    }
  }
}

export default function App() {
  const [configState, setConfigState] = useState<ConfigState>({ status: 'loading' })
  const [configAttempt, setConfigAttempt] = useState(0)
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const { state, start, stop } = useReview()

  useEffect(() => {
    const controller = new AbortController()
    fetchConfig(controller.signal)
      .then((config) => setConfigState({ status: 'ready', config }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setConfigState({ status: 'failed', message: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [configAttempt])

  const config = configState.status === 'ready' ? configState.config : null
  const running = state.phase === 'running'

  const plannedEngine = (id: LaneId): LaneEngine | null =>
    config?.lanes.find((lane) => lane.id === id)?.engine ?? null

  const run = useCallback(() => {
    if (running) return
    const found = problemWith(code, config)
    setProblem(found)
    if (found) {
      textarea.current?.focus()
      return
    }
    void start(code)
  }, [code, config, running, start])

  const changeCode = useCallback((next: string) => {
    setCode(next)
    setProblem(null)
  }, [])

  return (
    <>
      <a
        href="#main"
        className="sr-only rounded-md bg-background px-3 py-2 text-sm font-medium focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        Skip to Content
      </a>

      <header className="border-b">
        <div className="mx-auto flex max-w-[100rem] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">Review Squad</h1>
            <p className="text-sm text-muted-foreground">
              Two Glean-grounded reviewers read one TypeScript snippet in parallel. A lead step merges what they find.
            </p>
          </div>
          <ModeBadge state={configState} />
        </div>
      </header>

      <main id="main" className="mx-auto max-w-[100rem] space-y-4 px-4 py-4 sm:px-6 sm:py-6">
        {configState.status === 'failed' ? (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>Could Not Read the Server Setup</AlertTitle>
            <AlertDescription>
              <p>{configState.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setConfigState({ status: 'loading' })
                  setConfigAttempt((attempt) => attempt + 1)
                }}
              >
                Try Again
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {config?.mode === 'replay' ? (
          <aside
            aria-label="Sample replay notice"
            className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground"
          >
            <strong className="font-medium text-foreground">Sample replay, not a live review.</strong>{' '}
            {config.replayReason}, so both lanes replay a bundled review of the buggy sample. Nothing is sent to Glean,
            and the cited documents are samples that ship with this app.
          </aside>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <SnippetForm
            className="h-[26rem] md:col-span-2 xl:col-span-1 xl:h-[36rem]"
            code={code}
            onCodeChange={changeCode}
            onLoadSample={() => {
              changeCode(SAMPLE_SNIPPET)
              textarea.current?.focus()
            }}
            onRun={run}
            onStop={stop}
            running={running}
            problem={problem}
            textareaRef={textarea}
          />
          {LANE_IDS.map((id) => (
            <LanePanel
              key={id}
              id={id}
              lane={state.lanes[id]}
              plannedEngine={plannedEngine(id)}
              className="h-[24rem] md:h-[30rem] xl:h-[36rem]"
            />
          ))}
        </div>

        <ReportView state={state} />
      </main>
    </>
  )
}
