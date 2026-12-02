import type { CoachResult, SessionDetail } from '../../shared/types.ts'
import type { Engine } from './engine.ts'
import { numberSessions, rank } from './evidence.ts'
import { heuristicCoach } from './heuristic.ts'
import { piCoach } from './pi-coach.ts'
import { MAX_SESSIONS } from './workspace.ts'

export interface CoachRequest {
  /** Oldest first. */
  sessions: SessionDetail[]
  agentsMd: string
  engine: Engine
  onProgress: (message: string) => void
  /** Aborts a running Pi agent, for example when the browser disconnects. */
  signal?: AbortSignal
}

export async function runCoach(request: CoachRequest): Promise<CoachResult> {
  const { engine, onProgress } = request
  const recent = request.sessions.slice(-MAX_SESSIONS)
  const sessions = numberSessions(recent)
  const base = { generatedAt: new Date().toISOString(), sessionCount: sessions.length }
  const projects = new Set(recent.map((session) => session.cwd))
  const scopeNotes = [
    ...(request.sessions.length > recent.length
      ? [`Read the newest ${recent.length} of ${request.sessions.length} sessions.`]
      : []),
    ...(projects.size > 1
      ? [`These sessions come from ${projects.size} projects and were read as one set, so check that each suggestion fits the project you apply it to.`]
      : []),
  ]

  let fallbackReason: string | undefined
  if (engine.pi) {
    try {
      const { drafts, notes } = await piCoach(engine.pi, {
        sessions,
        agentsMd: request.agentsMd,
        onProgress,
        signal: request.signal,
      })
      const model = `${engine.pi.model.provider}/${engine.pi.model.id}`
      return { ...base, engine: 'pi', model, suggestions: rank(drafts), notes: [...scopeNotes, ...notes] }
    } catch (error) {
      if (request.signal?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      fallbackReason = `The Pi agent run failed (${message}), so these come from the offline heuristic.`
      onProgress('Pi agent run failed, using the offline heuristic')
    }
  } else if (engine.status.mode === 'heuristic') {
    fallbackReason = engine.status.reason
  }

  onProgress(`Scanning ${sessions.length} sessions for repeated patterns`)
  const { drafts, notes } = heuristicCoach(sessions)
  return { ...base, engine: 'heuristic', fallbackReason, suggestions: rank(drafts), notes: [...scopeNotes, ...notes] }
}
