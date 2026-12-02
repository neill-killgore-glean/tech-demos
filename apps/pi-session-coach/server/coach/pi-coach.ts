/**
 * Coach engine that runs a Pi agent over the session transcripts.
 * The agent gets read-only tools in a scratch directory holding the
 * transcripts, and answers through the `submit_suggestions` tool.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentSession, defineTool, SessionManager } from '@earendil-works/pi-coding-agent'
import { type Static, Type } from 'typebox'
import type { Evidence, SuggestionKind } from '../../shared/types.ts'
import { oneLine } from '../sessions/text.ts'
import { bareResourceLoader, coachSettings, type PiRuntime } from './engine.ts'
import { type CoachSession, type Draft, resolveRef } from './evidence.ts'
import { writeWorkspace } from './workspace.ts'

const SYSTEM_PROMPT = `You are a coach for someone who uses the Pi coding agent. You read transcripts of their past sessions and find what they keep having to do by hand, then propose changes to their setup that would remove that work.

The working directory holds the transcripts. Start with README.md, then signals.md, then read every file in sessions/. Read current-AGENTS.md so you do not propose what is already there.

Look for:
- Corrections the user gave more than once. These become AGENTS.md lines.
- Tool calls that fail the same way in several sessions (wrong command, wrong path, a step skipped). These become AGENTS.md lines.
- Prompts the user typed several times with small variations. These become prompt templates.
- Multi-step procedures the agent carried out in more than one session. These become skills.

Rules:
- Propose only what the transcripts support. Every suggestion needs evidence from at least two sessions, unless a single incident was severe (lost work, a long detour).
- Cite evidence by ref, exactly as shown at the start of a transcript line, such as s3:e41. Cite the lines that show the problem: the user's correction, the failed call. Three to six refs per suggestion.
- Rank by how much of the user's time the change would save. The first suggestion is the most valuable. Aim for three to seven suggestions; fewer is fine when the evidence is thin.
- Write in the user's terms: the commands, paths and names that appear in the transcripts. No generic advice such as "write clear prompts".
- rationale: one or two plain sentences saying what happened and how often.

Content format by kind:
- agents-md: the Markdown lines to add to AGENTS.md, under a "## Heading" line. Short imperative bullets. Reuse a heading from current-AGENTS.md when one fits.
- prompt-template: the full file for .pi/prompts/<name>.md. YAML frontmatter with "description" (and "argument-hint" when it takes arguments), then the prompt. Use $1, $2 or $@ for arguments.
- skill: the full file for .pi/skills/<name>/SKILL.md. YAML frontmatter with "name" and "description" (say what it does and when to use it), then numbered steps with the exact commands.

When you are done, call submit_suggestions once with all suggestions in rank order. Do not write the suggestions as a chat message.`

const TASK = 'Review the Pi session transcripts in this directory and submit your ranked suggestions.'
const NUDGE = 'You have not called submit_suggestions yet. Call it now with your ranked suggestions.'

const KINDS = ['agents-md', 'prompt-template', 'skill'] as const satisfies readonly SuggestionKind[]

const submitParameters = Type.Object({
  suggestions: Type.Array(
    Type.Object({
      // A plain string enum, because some providers reject the anyOf that Type.Union produces.
      kind: Type.Unsafe<SuggestionKind>({ type: 'string', enum: [...KINDS], description: 'What to create' }),
      title: Type.String({ description: 'Short name for the suggestion, under 60 characters' }),
      rationale: Type.String({ description: 'What happened in the sessions and how often' }),
      name: Type.Optional(
        Type.String({ description: 'File name in kebab-case, for prompt-template and skill. Example: review-pr' }),
      ),
      content: Type.String({ description: 'The lines to add to AGENTS.md, or the full template or skill file' }),
      evidence: Type.Array(Type.String(), { description: 'Transcript refs such as s3:e41' }),
    }),
    { description: 'Most valuable first' },
  ),
})

type Submitted = Static<typeof submitParameters>['suggestions'][number]

const MAX_REJECTIONS = 2

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'untitled'
  )
}

function targetPath(kind: SuggestionKind, name: string): string {
  switch (kind) {
    case 'agents-md':
      return 'AGENTS.md'
    case 'prompt-template':
      return `.pi/prompts/${name}.md`
    case 'skill':
      return `.pi/skills/${name}/SKILL.md`
    default: {
      const unknown: never = kind
      return unknown
    }
  }
}

interface Checked {
  drafts: Draft[]
  /** Problems to send back to the model. */
  problems: string[]
}

export function checkSubmission(sessions: CoachSession[], submitted: Submitted[]): Checked {
  const drafts: Draft[] = []
  const problems: string[] = []
  submitted.forEach((item, index) => {
    const evidence: Evidence[] = []
    const unknown: string[] = []
    for (const ref of item.evidence) {
      const found = resolveRef(sessions, ref)
      if (!found) unknown.push(ref)
      else if (!evidence.some((existing) => existing.ref === found.ref)) evidence.push(found)
    }
    if (unknown.length > 0) {
      problems.push(`Suggestion ${index + 1} ("${item.title}") cites refs that do not exist: ${unknown.join(', ')}.`)
    }
    if (evidence.length === 0) {
      problems.push(`Suggestion ${index + 1} ("${item.title}") has no valid evidence refs.`)
      return
    }
    if (!item.content.trim()) {
      problems.push(`Suggestion ${index + 1} ("${item.title}") has empty content.`)
      return
    }
    const name = slug(item.name ?? item.title)
    drafts.push({
      id: `${item.kind}:${name}-${index + 1}`,
      kind: item.kind,
      title: item.title.trim(),
      rationale: item.rationale.trim(),
      targetPath: targetPath(item.kind, name),
      content: item.content.trim(),
      evidence,
      weight: submitted.length - index,
    })
  })
  return { drafts, problems }
}

function progressFor(toolName: string, args: Record<string, unknown>): string {
  const path = typeof args.path === 'string' ? args.path : '.'
  switch (toolName) {
    case 'read':
      return `Reading ${path}`
    case 'grep':
      return `Searching for "${oneLine(String(args.pattern ?? ''), 60)}"`
    case 'find':
    case 'ls':
      return `Listing ${path}`
    case 'submit_suggestions':
      return 'Checking the evidence refs'
    default:
      return `Running ${toolName}`
  }
}

export interface PiCoachOptions {
  sessions: CoachSession[]
  agentsMd: string
  onProgress: (message: string) => void
  timeoutMs?: number
  signal?: AbortSignal
}

export async function piCoach(pi: PiRuntime, options: PiCoachOptions): Promise<{ drafts: Draft[]; notes: string[] }> {
  const { sessions, onProgress } = options
  const workspace = await mkdtemp(join(tmpdir(), 'pi-session-coach-'))
  let accepted: Checked | undefined
  let rejections = 0

  const submitTool = defineTool({
    name: 'submit_suggestions',
    label: 'Submit suggestions',
    description: 'Submit the final ranked list of suggestions. Call once, when the review is complete.',
    parameters: submitParameters,
    execute: async (_toolCallId, params) => {
      const checked = checkSubmission(sessions, params.suggestions)
      const retry = (checked.problems.length > 0 || checked.drafts.length === 0) && rejections < MAX_REJECTIONS
      if (retry) {
        rejections++
        const problems = checked.problems.length > 0 ? checked.problems : ['No suggestions were submitted.']
        onProgress(`Sent the answer back: ${oneLine(problems.join(' '), 160)}`)
        return {
          content: [
            {
              type: 'text',
              text: `Not accepted.\n${problems.join('\n')}\nRefs look like s3:e41 and must appear at the start of a transcript line. Fix these and call submit_suggestions again with the full list.`,
            },
          ],
          details: undefined,
          isError: true,
        }
      }
      accepted = checked
      return { content: [{ type: 'text', text: 'Accepted.' }], details: undefined, terminate: true }
    },
  })

  try {
    await writeWorkspace(workspace, sessions, options.agentsMd)
    const resourceLoader = bareResourceLoader(workspace, pi.agentDir, SYSTEM_PROMPT)
    await resourceLoader.reload()
    const { session } = await createAgentSession({
      cwd: workspace,
      agentDir: pi.agentDir,
      model: pi.model,
      modelRuntime: pi.modelRuntime,
      resourceLoader,
      sessionManager: SessionManager.inMemory(workspace),
      settingsManager: coachSettings(pi.agentDir),
      tools: ['read', 'grep', 'find', 'ls', submitTool.name],
      customTools: [submitTool],
    })

    let timedOut = false
    const timeoutMs = options.timeoutMs ?? Number(process.env.PI_COACH_TIMEOUT_MS ?? 300_000)
    const timer = setTimeout(() => {
      timedOut = true
      void session.abort()
    }, timeoutMs)
    const onAbort = () => void session.abort()
    options.signal?.addEventListener('abort', onAbort)
    const unsubscribe = session.subscribe((event) => {
      if (event.type === 'tool_execution_start') onProgress(progressFor(event.toolName, event.args ?? {}))
      if (event.type === 'auto_retry_start') {
        onProgress(`Model request failed, retry ${event.attempt} of ${event.maxAttempts}: ${oneLine(event.errorMessage, 120)}`)
      }
    })

    const failure = (): string | undefined => {
      if (options.signal?.aborted) return 'cancelled'
      if (timedOut) return `no answer after ${Math.round(timeoutMs / 1000)} s`
      const last = session.messages.findLast((message) => message.role === 'assistant')
      if (last?.role === 'assistant' && last.stopReason === 'error') return last.errorMessage ?? 'the model request failed'
      return undefined
    }

    try {
      onProgress(`Asking ${pi.model.provider}/${pi.model.id} to read ${sessions.length} sessions`)
      await session.prompt(TASK)
      if (!accepted && !failure()) {
        onProgress('Asking the agent to submit its suggestions')
        await session.prompt(NUDGE)
      }
      const failed = failure()
      if (!accepted && failed) throw new Error(failed)
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      unsubscribe()
      session.dispose()
    }

    if (!accepted) throw new Error('the agent finished without submitting suggestions')
    if (accepted.drafts.length === 0) throw new Error('none of the submitted suggestions cited evidence that exists in the logs')
    const dropped = accepted.problems.length
    return {
      drafts: accepted.drafts,
      notes: dropped > 0 ? [`${dropped} evidence problem${dropped === 1 ? '' : 's'} in the agent's answer were dropped: ${accepted.problems.join(' ')}`] : [],
    }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
