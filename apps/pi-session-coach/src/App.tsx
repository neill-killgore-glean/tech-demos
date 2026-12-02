import type { AppState, Evidence, LoadResult, SessionDetail } from '@shared/types'
import { Bot, Loader2, Sparkles, WifiOff } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type CoachState, CoachView } from '@/features/coach/coach-view'
import { SessionSidebar } from '@/features/sessions/session-sidebar'
import { TimelineView } from '@/features/timeline/timeline-view'
import { api, streamCoach } from '@/lib/api'

type Tab = 'timeline' | 'coach'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function EngineBadge({ state }: { state: AppState }) {
  const { engine } = state
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="h-6 cursor-help gap-1.5">
          {engine.mode === 'pi' ? <Bot /> : <WifiOff />}
          {engine.mode === 'pi' ? `Pi agent · ${engine.model}` : 'Offline heuristic'}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-80">
        {engine.mode === 'pi'
          ? 'Coach me runs a Pi agent with this model over your session logs.'
          : `Coach me uses pattern matching, not a model. ${engine.reason}`}
      </TooltipContent>
    </Tooltip>
  )
}

export default function App() {
  const [state, setState] = useState<AppState>()
  const [loadError, setLoadError] = useState<string>()
  const [selectedId, setSelectedId] = useState<string>()
  const [detail, setDetail] = useState<SessionDetail>()
  const [tab, setTab] = useState<Tab>('timeline')
  const [focusEventId, setFocusEventId] = useState<string>()
  const [coach, setCoach] = useState<CoachState>({ status: 'idle' })
  const [agentsMd, setAgentsMd] = useState('')
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const coachRun = useRef<AbortController>(undefined)

  const adopt = useCallback((next: AppState) => {
    setState(next)
    setAgentsMd(next.agentsMd?.content ?? '')
    setSelectedId((current) =>
      next.sessions.some((session) => session.id === current) ? current : next.sessions[0]?.id,
    )
  }, [])

  useEffect(() => {
    api.state().then(adopt, (error) => setLoadError(errorText(error)))
    return () => coachRun.current?.abort()
  }, [adopt])

  useEffect(() => {
    if (!selectedId) return
    let stale = false
    api.session(selectedId).then(
      (loaded) => {
        if (!stale) setDetail(loaded)
      },
      (error) => toast.error(errorText(error)),
    )
    return () => {
      stale = true
    }
  }, [selectedId, state])

  function onLoaded(result: LoadResult) {
    if (result.added === 0) return
    coachRun.current?.abort()
    setCoach({ status: 'idle' })
    setFocusEventId(undefined)
    adopt(result.state)
    setTab('timeline')
  }

  async function runCoach() {
    coachRun.current?.abort()
    const run = new AbortController()
    coachRun.current = run
    setTab('coach')
    setExcluded(new Set())
    setCoach({ status: 'running', progress: [] })
    try {
      const result = await streamCoach(
        agentsMd,
        (message) =>
          setCoach((current) =>
            current.status === 'running' ? { status: 'running', progress: [...current.progress, message] } : current,
          ),
        run.signal,
      )
      if (!run.signal.aborted) setCoach({ status: 'done', result })
    } catch (error) {
      if (!run.signal.aborted) setCoach({ status: 'error', message: errorText(error) })
    }
  }

  function openEvidence(evidence: Evidence) {
    setSelectedId(evidence.sessionId)
    setFocusEventId(evidence.eventId)
    setTab('timeline')
  }

  if (!state) {
    return (
      <div className="flex h-svh items-center justify-center text-sm text-muted-foreground">
        {loadError ?? (
          <>
            <Loader2 className="mr-2 size-4 animate-spin" />
            Loading sessions
          </>
        )}
      </div>
    )
  }

  const running = coach.status === 'running'
  const shown = detail?.id === selectedId ? detail : undefined
  return (
    <div className="flex h-svh flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-4 py-2.5">
        <div className="flex items-baseline gap-3">
          <h1 className="text-base font-semibold">Pi Session Coach</h1>
          <p className="hidden text-sm text-muted-foreground md:block">
            What your Pi session logs say you should write down
          </p>
        </div>
        <div className="flex items-center gap-3">
          <EngineBadge state={state} />
          <Button onClick={() => void runCoach()} disabled={running || state.sessions.length === 0}>
            {running ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {running ? 'Coaching' : 'Coach me'}
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <SessionSidebar
          state={state}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id)
            setFocusEventId(undefined)
            setTab('timeline')
          }}
          onLoaded={onLoaded}
        />
        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="min-w-0 flex-1 gap-0">
          <div className="border-b px-4 py-2">
            <TabsList>
              <TabsTrigger value="timeline">Timeline</TabsTrigger>
              <TabsTrigger value="coach">
                Coach
                {coach.status === 'done' && (
                  <span className="text-muted-foreground tabular-nums">{coach.result.suggestions.length}</span>
                )}
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="timeline" className="min-h-0 flex-1 overflow-y-auto">
            {shown ? (
              <TimelineView key={shown.id} session={shown} focusEventId={focusEventId} />
            ) : (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">
                {selectedId ? 'Loading session' : 'Load a session to see its timeline.'}
              </p>
            )}
          </TabsContent>
          <TabsContent value="coach" className="min-h-0 flex-1 overflow-y-auto">
            <CoachView
              coach={coach}
              engine={state.engine}
              sessionCount={state.sessions.length}
              onRun={() => void runCoach()}
              agentsMdSource={state.agentsMd}
              agentsMd={agentsMd}
              onAgentsMdChange={setAgentsMd}
              excluded={excluded}
              onExcludedChange={(id, isExcluded) =>
                setExcluded((current) => {
                  const next = new Set(current)
                  if (isExcluded) next.add(id)
                  else next.delete(id)
                  return next
                })
              }
              onOpenEvidence={openEvidence}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
