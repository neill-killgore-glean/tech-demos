import type {
  Evidence,
  SessionDetail,
  Suggestion,
  SuggestionKind,
  TimelineEvent,
} from '../../shared/types.ts'
import { oneLine, trimMiddle } from '../sessions/text.ts'

/** A session with the short key the coach cites it by: s1 is the oldest. */
export interface CoachSession {
  key: string
  detail: SessionDetail
}

/** A suggestion before ranking. */
export interface Draft {
  id: string
  kind: SuggestionKind
  title: string
  rationale: string
  targetPath: string
  content: string
  evidence: Evidence[]
  /** Higher sorts first. */
  weight: number
}

export function numberSessions(sessionsOldestFirst: SessionDetail[]): CoachSession[] {
  return sessionsOldestFirst.map((detail, index) => ({ key: `s${index + 1}`, detail }))
}

export function refOf(session: CoachSession, event: TimelineEvent): string {
  return `${session.key}:e${event.ordinal}`
}

function describe(event: TimelineEvent): { label: string; text: string } {
  switch (event.kind) {
    case 'prompt':
      return { label: event.correction ? 'You corrected the agent' : 'Your prompt', text: trimMiddle(event.text, 600) }
    case 'assistant': {
      if (event.stopReason === 'aborted') {
        return { label: 'You interrupted the agent', text: event.text || '(stopped before any text)' }
      }
      if (event.stopReason === 'error') return { label: 'Provider error', text: event.errorMessage ?? '' }
      return { label: 'Agent', text: trimMiddle(event.text, 600) }
    }
    case 'tool': {
      const status = !event.result ? 'no result' : event.result.isError ? 'failed' : 'ok'
      const output = event.result ? `\n${trimMiddle(event.result.text.trim(), 360)}` : ''
      return { label: `${event.toolName} ${status}`, text: `${event.summary}${output}` }
    }
    case 'bash':
      return { label: 'You ran a command', text: `${event.command}\n${trimMiddle(event.output, 360)}` }
    case 'marker':
      return { label: event.marker.replaceAll('_', ' '), text: oneLine(event.text, 400) }
    default: {
      const unknown: never = event
      return unknown
    }
  }
}

export function toEvidence(session: CoachSession, event: TimelineEvent): Evidence {
  return {
    ref: refOf(session, event),
    sessionId: session.detail.id,
    sessionName: session.detail.name,
    eventId: event.id,
    timestamp: event.timestamp,
    ...describe(event),
  }
}

/** Looks up a ref such as `s3:e41`. Returns null when it points at nothing. */
export function resolveRef(sessions: CoachSession[], ref: string): Evidence | null {
  const match = /^\[?(s\d+):e(\d+)\]?$/i.exec(ref.trim())
  if (!match) return null
  const session = sessions.find((candidate) => candidate.key === match[1].toLowerCase())
  const event = session?.detail.events[Number(match[2]) - 1]
  return session && event ? toEvidence(session, event) : null
}

const KIND_ORDER: SuggestionKind[] = ['agents-md', 'prompt-template', 'skill']

export function rank(drafts: Draft[]): Suggestion[] {
  return [...drafts]
    .sort((a, b) => b.weight - a.weight || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
    .map(({ weight: _weight, ...draft }, index) => ({
      ...draft,
      rank: index + 1,
      sessionCount: new Set(draft.evidence.map((item) => item.sessionId)).size,
    }))
}
