import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TimelineEvent } from '../../shared/types.ts'
import { oneLine, trimMiddle } from '../sessions/text.ts'
import { type CoachSession, refOf } from './evidence.ts'

/** The agent reads at most this many sessions, newest kept. */
export const MAX_SESSIONS = 40

const INDENT = '        '

function indent(text: string): string {
  return text.split('\n').join(`\n${INDENT}`)
}

function line(session: CoachSession, event: TimelineEvent): string | null {
  const ref = `[${refOf(session, event)}]`
  const abandoned = event.offBranch ? ' [ABANDONED BRANCH]' : ''
  switch (event.kind) {
    case 'prompt': {
      const tag = event.correction ? ' [CORRECTION]' : ''
      return `${ref} USER${tag}${abandoned}: ${indent(trimMiddle(event.text, 1500))}`
    }
    case 'assistant': {
      if (event.stopReason === 'aborted') {
        return `${ref} ASSISTANT [INTERRUPTED BY USER]${abandoned}: ${oneLine(event.text, 300)}`
      }
      if (event.stopReason === 'error') {
        return `${ref} ASSISTANT [PROVIDER ERROR]${abandoned}: ${oneLine(event.errorMessage ?? '', 200)}`
      }
      return `${ref} ASSISTANT${abandoned}: ${indent(trimMiddle(event.text, 600))}`
    }
    case 'tool': {
      const retry = event.retry ? ` [RETRY of e${event.retry.ofOrdinal}]` : ''
      const head = `${ref} TOOL ${event.toolName}${retry}${abandoned}: ${event.summary}`
      if (!event.result) return head
      const status = event.result.isError ? 'ERROR' : 'ok'
      return `${head}\n${INDENT}-> ${status}: ${oneLine(event.result.text, event.result.isError ? 400 : 200)}`
    }
    case 'bash':
      return `${ref} USER RAN${abandoned}: ${oneLine(event.command, 220)}\n${INDENT}-> exit ${event.exitCode ?? '?'}: ${oneLine(event.output, 200)}`
    case 'marker':
      if (event.marker === 'thinking_level_change' || event.marker === 'session_name') return null
      return `${ref} (${event.marker.replaceAll('_', ' ')}) ${oneLine(event.text, 300)}`
    default: {
      const unknown: never = event
      return unknown
    }
  }
}

export function renderTranscript(session: CoachSession): string {
  const { detail } = session
  const { stats } = detail
  const header = [
    `# ${session.key}: ${detail.name}`,
    `project: ${detail.cwd}`,
    `when: ${detail.startedAt} to ${detail.endedAt}`,
    `counts: ${stats.prompts} prompts, ${stats.toolCalls} tool calls, ${stats.toolErrors} failed, ${stats.retries} retries, ${stats.corrections} corrections, ${stats.aborts} interruptions`,
    '',
  ]
  const lines = detail.events.map((event) => line(session, event)).filter((text): text is string => text !== null)
  return [...header, ...lines, ''].join('\n')
}

function renderSignals(sessions: CoachSession[]): string {
  const out = [
    '# Signals',
    '',
    'Flags computed by simple pattern matching. They point at places worth reading; they are not conclusions.',
    '',
    '## Corrections and interruptions',
  ]
  for (const session of sessions) {
    for (const event of session.detail.events) {
      if (event.kind === 'prompt' && event.correction) {
        out.push(`- [${refOf(session, event)}] ${oneLine(event.text, 200)}`)
      }
    }
  }
  out.push('', '## Failed tool calls')
  for (const session of sessions) {
    for (const event of session.detail.events) {
      if (event.kind === 'tool' && event.result?.isError) {
        out.push(`- [${refOf(session, event)}] ${event.toolName}: ${oneLine(event.summary, 120)} -> ${oneLine(event.result.text, 140)}`)
      }
    }
  }
  return `${out.join('\n')}\n`
}

const README = `# Pi session transcripts

- \`sessions/sN.md\`: one transcript per session, oldest first (s1 is the oldest).
- \`signals.md\`: heuristic flags with refs. A starting point.
- \`current-AGENTS.md\`: the project's AGENTS.md as it is today.

Every transcript line starts with a ref in square brackets, for example \`[s3:e41]\`.
Cite evidence with these refs exactly (without the brackets): \`s3:e41\`.

Tags: \`[CORRECTION]\` the user redirected the agent, \`[INTERRUPTED BY USER]\` the user pressed Escape,
\`[RETRY of eN]\` a tool call repeating an earlier failed one, \`[ABANDONED BRANCH]\` the user rewound past this point.
`

export async function writeWorkspace(directory: string, sessions: CoachSession[], agentsMd: string): Promise<void> {
  await mkdir(join(directory, 'sessions'), { recursive: true })
  await Promise.all([
    writeFile(join(directory, 'README.md'), README),
    writeFile(join(directory, 'signals.md'), renderSignals(sessions)),
    writeFile(join(directory, 'current-AGENTS.md'), agentsMd.trim() ? `${agentsMd.trim()}\n` : '(no AGENTS.md yet)\n'),
    ...sessions.map((session) => writeFile(join(directory, 'sessions', `${session.key}.md`), renderTranscript(session))),
  ])
}
