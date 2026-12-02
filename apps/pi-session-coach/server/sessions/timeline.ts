import {
  parseSessionEntries,
  SessionManager,
  type SessionEntry,
  type SessionHeader,
} from '@earendil-works/pi-coding-agent'
import type {
  AssistantEvent,
  MarkerType,
  PromptEvent,
  SessionStats,
  TimelineEvent,
  ToolEvent,
} from '../../shared/types.ts'
import { correctionPhrase, sameCommand } from './flags.ts'
import { contentText, oneLine, trimMiddle } from './text.ts'

export interface ParsedSession {
  header: SessionHeader
  entries: SessionEntry[]
  /** Ids on the path from the root to the active leaf. */
  activeIds: Set<string>
  name: string | undefined
}

const RETRY_LOOKBACK = 12
const PATH_TOOLS = new Set(['read', 'edit', 'write'])

/**
 * Parses a session file with Pi's own reader. Pi migrates older file versions
 * and resolves the active branch; nothing about the format is re-implemented here.
 */
export function parseSession(text: string): ParsedSession {
  const fileEntries = parseSessionEntries(text)
  const header = fileEntries.find((entry): entry is SessionHeader => entry.type === 'session')
  if (!header) throw new Error('Not a Pi session file: the first line is not a `session` header')
  const manager = SessionManager.inMemory(header.cwd || '/', undefined, fileEntries)
  const entries = manager.getEntries().filter((entry) => typeof entry.id === 'string')
  if (entries.length === 0) throw new Error('The session has no entries')
  return {
    header,
    entries,
    activeIds: new Set(manager.getBranch().map((entry) => entry.id)),
    name: manager.getSessionName(),
  }
}

interface LooseMessage {
  role: string
  content?: unknown
  [key: string]: unknown
}

function messageOf(entry: SessionEntry | undefined): LooseMessage | undefined {
  return entry?.type === 'message' ? (entry.message as unknown as LooseMessage) : undefined
}

function summarizeTool(name: string, args: Record<string, unknown>): { summary: string; target: string } {
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')
  if (name === 'bash' || name === 'powershell') {
    return { summary: oneLine(text('command'), 220), target: text('command') }
  }
  if (PATH_TOOLS.has(name)) return { summary: text('path'), target: text('path').replace(/^\.\//, '') }
  if (name === 'grep') {
    const summary = `${text('pattern')}${text('path') ? ` in ${text('path')}` : ''}`
    return { summary: oneLine(summary, 220), target: JSON.stringify(args) }
  }
  const json = JSON.stringify(args)
  return { summary: oneLine(text('path') || text('pattern') || json, 220), target: json }
}

function isSameTarget(a: ToolEvent, b: ToolEvent): boolean {
  if (a.toolName !== b.toolName) return false
  if (a.toolName === 'bash' || a.toolName === 'powershell') return sameCommand(a.target, b.target)
  return a.target === b.target
}

export function buildTimeline(parsed: ParsedSession): { events: TimelineEvent[]; stats: SessionStats } {
  const byId = new Map(parsed.entries.map((entry) => [entry.id, entry]))
  const events: TimelineEvent[] = []
  const toolsByCallId = new Map<string, ToolEvent>()
  const models = new Set<string>()
  let totalTokens = 0
  let costUsd = 0

  /** Nearest ancestor that is a user or assistant message. */
  const previousTurn = (entry: SessionEntry): LooseMessage | undefined => {
    let current = entry.parentId ? byId.get(entry.parentId) : undefined
    while (current) {
      const message = messageOf(current)
      if (message && (message.role === 'user' || message.role === 'assistant')) return message
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return undefined
  }

  const hasEarlierPrompt = (entry: SessionEntry): boolean => {
    let current = entry.parentId ? byId.get(entry.parentId) : undefined
    while (current) {
      if (messageOf(current)?.role === 'user') return true
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return false
  }

  const base = (entry: SessionEntry, suffix = '') => ({
    id: `${entry.id}${suffix}`,
    ordinal: events.length + 1,
    entryId: entry.id,
    timestamp: entry.timestamp,
    offBranch: !parsed.activeIds.has(entry.id),
  })

  const marker = (entry: SessionEntry, type: MarkerType, text: string) => {
    events.push({ ...base(entry), kind: 'marker', marker: type, text })
  }

  for (const entry of parsed.entries) {
    switch (entry.type) {
      case 'message': {
        const message = entry.message as unknown as LooseMessage
        if (message.role === 'user') {
          const text = contentText(message.content).trim()
          if (!text) break
          const event: PromptEvent = { ...base(entry), kind: 'prompt', text: trimMiddle(text, 6000) }
          if (previousTurn(entry)?.stopReason === 'aborted') {
            event.correction = { reason: 'after-abort' }
          } else if (hasEarlierPrompt(entry)) {
            const matched = correctionPhrase(text)
            if (matched) event.correction = { reason: 'phrasing', matched }
          }
          events.push(event)
        } else if (message.role === 'assistant') {
          const blocks = Array.isArray(message.content) ? (message.content as Record<string, unknown>[]) : []
          const text = contentText(blocks).trim()
          const calls = blocks.filter((block) => block.type === 'toolCall')
          const stopReason = String(message.stopReason ?? '')
          const model = `${message.provider ?? 'unknown'}/${message.model ?? 'unknown'}`
          models.add(model)
          const usage = message.usage as { totalTokens?: number; cost?: { total?: number } } | undefined
          totalTokens += usage?.totalTokens ?? 0
          costUsd += usage?.cost?.total ?? 0
          const failed = stopReason === 'error' || stopReason === 'aborted'
          const retryOfError = previousTurn(entry)?.stopReason === 'error'
          if (text || failed || calls.length === 0 || retryOfError) {
            const event: AssistantEvent = {
              ...base(entry),
              kind: 'assistant',
              text: trimMiddle(text, 3000),
              model,
              stopReason,
            }
            if (typeof message.errorMessage === 'string') event.errorMessage = trimMiddle(message.errorMessage, 600)
            if (retryOfError) event.retryOfError = true
            events.push(event)
          }
          calls.forEach((call, index) => {
            const args = (call.arguments ?? {}) as Record<string, unknown>
            const name = String(call.name ?? 'tool')
            const event: ToolEvent = {
              ...base(entry, `:t${index}`),
              kind: 'tool',
              toolName: name,
              ...summarizeTool(name, args),
              args: trimMiddle(JSON.stringify(args, null, 2), 2400),
            }
            toolsByCallId.set(String(call.id), event)
            events.push(event)
          })
        } else if (message.role === 'toolResult') {
          const result = {
            isError: message.isError === true,
            text: trimMiddle(contentText(message.content), 2400),
            ...(typeof message.durationMs === 'number' ? { durationMs: message.durationMs } : {}),
          }
          const call = toolsByCallId.get(String(message.toolCallId))
          if (call) {
            call.result = result
          } else {
            const name = String(message.toolName ?? 'tool')
            events.push({ ...base(entry), kind: 'tool', toolName: name, summary: '', target: '', args: '', result })
          }
        } else if (message.role === 'bashExecution') {
          events.push({
            ...base(entry),
            kind: 'bash',
            command: String(message.command ?? ''),
            output: trimMiddle(String(message.output ?? ''), 2400),
            exitCode: typeof message.exitCode === 'number' ? message.exitCode : null,
          })
        } else if (message.role === 'custom' && message.display === true) {
          marker(entry, 'custom', `${message.customType}: ${oneLine(contentText(message.content), 300)}`)
        }
        break
      }
      case 'model_change':
        marker(entry, 'model_change', `${entry.provider}/${entry.modelId}`)
        break
      case 'thinking_level_change':
        marker(entry, 'thinking_level_change', entry.thinkingLevel)
        break
      case 'compaction':
        marker(entry, 'compaction', `${entry.tokensBefore.toLocaleString('en-US')} tokens summarized. ${oneLine(entry.summary, 400)}`)
        break
      case 'branch_summary':
        marker(entry, 'branch_summary', oneLine(entry.summary, 400))
        break
      case 'session_info':
        if (entry.name) marker(entry, 'session_name', entry.name)
        break
      case 'label':
        if (entry.label) marker(entry, 'label', entry.label)
        break
      case 'custom_message':
        if (entry.display) marker(entry, 'custom', `${entry.customType}: ${oneLine(contentText(entry.content), 300)}`)
        break
      case 'custom':
      case 'usage':
      case 'context_edit':
        break
      default: {
        const unknown: never = entry
        void unknown
      }
    }
  }

  const tools = events.filter((event): event is ToolEvent => event.kind === 'tool')
  tools.forEach((tool, index) => {
    for (let back = index - 1; back >= Math.max(0, index - RETRY_LOOKBACK); back--) {
      const earlier = tools[back]
      if (!earlier.result || !isSameTarget(earlier, tool)) continue
      if (earlier.result.isError) tool.retry = { ofEventId: earlier.id, ofOrdinal: earlier.ordinal }
      break
    }
  })

  const first = parsed.entries[0].timestamp
  const last = parsed.entries[parsed.entries.length - 1].timestamp
  const stats: SessionStats = {
    prompts: events.filter((event) => event.kind === 'prompt').length,
    toolCalls: tools.length,
    toolErrors: tools.filter((tool) => tool.result?.isError).length,
    retries:
      tools.filter((tool) => tool.retry).length +
      events.filter((event) => event.kind === 'assistant' && event.retryOfError).length,
    corrections: events.filter((event) => event.kind === 'prompt' && event.correction).length,
    aborts: events.filter((event) => event.kind === 'assistant' && event.stopReason === 'aborted').length,
    durationMs: Math.max(0, Date.parse(last) - Date.parse(first)),
    totalTokens,
    costUsd,
    models: [...models],
  }
  return { events, stats }
}

/**
 * The project's AGENTS.md as the agent saw it. Pi stores the system prompt in
 * the session, with each context file wrapped in `<project_instructions path>`.
 */
export function projectInstructions(parsed: ParsedSession): { path: string; content: string } | null {
  let context: string | null | undefined
  for (const entry of parsed.entries) {
    const system = entry.type === 'compaction' ? (entry.systemMessage as LooseMessage | undefined) : messageOf(entry)
    if (!system || system.role !== 'system') continue
    const sections = system.sections as Record<string, string | null> | undefined
    if (sections && 'project_context' in sections) context = sections.project_context
  }
  if (!context) return null
  const files = [...context.matchAll(/<project_instructions path="([^"]+)">\n?([\s\S]*?)\n?<\/project_instructions>/g)].map(
    // Pi pads the file with newlines, so the original ending is unknown. Assume one trailing newline.
    (match) => ({ path: match[1], content: `${match[2].trim()}\n` }),
  )
  if (files.length === 0) return null
  const cwd = parsed.header.cwd.replace(/\/+$/, '')
  const inProject = files.filter((file) => file.path.startsWith(`${cwd}/`) && /AGENTS\.md$/i.test(file.path))
  // The file closest to the working directory is listed last.
  return inProject.at(-1) ?? files.at(-1) ?? null
}
