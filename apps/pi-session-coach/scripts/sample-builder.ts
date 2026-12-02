/**
 * Writes Pi session files (format v3) the way Pi 1.7 does: a `session` header,
 * `model_change` and `thinking_level_change`, a leading system message, then
 * the conversation as a tree of entries linked by `parentId`.
 *
 * The shape was copied from a session written by the real SDK; see
 * `server/sessions/fixtures/pi-1.7.0-real.jsonl`. Ids, timestamps and token
 * counts come from a seeded generator so the output is reproducible.
 */

export interface ToolCall {
  name: string
  arguments: Record<string, unknown>
}

interface Entry {
  type: string
  id: string
  parentId: string | null
  timestamp: string
  [key: string]: unknown
}

const PRICE_PER_MILLION = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TOOLS_ADDED = [
  {
    name: 'read',
    description:
      'Read the contents of a file. Supports text files and images. Output is truncated to 2000 lines or 50KB. Use offset/limit for large files.',
    parameters: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Path to the file to read (relative or absolute)' },
        offset: { type: 'number', description: 'Line number to start reading from (1-indexed)' },
        limit: { type: 'number', description: 'Maximum number of lines to read' },
      },
    },
  },
  {
    name: 'bash',
    description:
      'Execute a bash command in the current working directory. Returns stdout and stderr. Output is truncated to last 2000 lines or 50KB (whichever is hit first). If truncated, full output is saved to a temp file. Optionally provide a timeout in seconds.',
    parameters: {
      type: 'object',
      required: ['command'],
      properties: {
        command: { type: 'string', description: 'Shell command to execute' },
        timeout: { type: 'number', description: 'Timeout in seconds (optional, no default timeout)' },
      },
    },
  },
  {
    name: 'edit',
    description:
      'Edit a file with exact text replacements. Each edits[].oldText must match a unique region of the original file.',
    parameters: {
      type: 'object',
      required: ['path', 'edits'],
      properties: {
        path: { type: 'string', description: 'Path to the file to edit (relative or absolute)' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            required: ['oldText', 'newText'],
            properties: { oldText: { type: 'string' }, newText: { type: 'string' } },
          },
        },
      },
    },
  },
  {
    name: 'write',
    description:
      'Write content to a file. Creates the file if it does not exist, overwrites if it does. Automatically creates parent directories.',
    parameters: {
      type: 'object',
      required: ['path', 'content'],
      properties: {
        path: { type: 'string', description: 'Path to the file to write (relative or absolute)' },
        content: { type: 'string', description: 'Content to write to the file' },
      },
    },
  },
]

export interface SessionOptions {
  seed: number
  start: string
  cwd: string
  agentsMd: string
  provider?: string
  model?: string
}

export class SessionBuilder {
  readonly id: string
  readonly cwd: string
  private readonly rand: () => number
  private readonly entries: Entry[] = []
  private readonly header: Record<string, unknown>
  private clock: number
  private leaf: string | null = null
  private provider: string
  private model: string
  private contextTokens = 0
  private cachedTokens = 0
  private pending: { id: string; name: string }[] = []
  private systemWritten = false
  private readonly agentsMd: string

  constructor(options: SessionOptions) {
    this.rand = mulberry32(options.seed)
    this.clock = Date.parse(options.start)
    this.cwd = options.cwd
    this.provider = options.provider ?? 'anthropic'
    this.model = options.model ?? 'claude-sonnet-4-5'
    this.id = this.uuid()
    this.header = { type: 'session', version: 3, id: this.id, timestamp: this.iso(), cwd: this.cwd }

    this.append({ type: 'model_change', provider: this.provider, modelId: this.model }, 4)
    this.append({ type: 'thinking_level_change', thinkingLevel: 'off' }, 1)
    this.agentsMd = options.agentsMd
  }

  /** `/name` in Pi: stored as a `session_info` entry. */
  name(name: string) {
    this.append({ type: 'session_info', name }, 2)
    return this
  }

  user(text: string, thinkSeconds = 45) {
    this.tick(thinkSeconds * 1000 * (0.7 + this.rand() * 0.6))
    this.systemMessage()
    this.contextTokens += this.tokens(text)
    return this.append({
      type: 'message',
      message: { role: 'user', content: [{ type: 'text', text }], timestamp: this.clock },
    })
  }

  /** An assistant turn that ends in tool calls. Follow with one `ok`/`fail` per call. */
  call(text: string, ...calls: ToolCall[]) {
    const content: Record<string, unknown>[] = []
    if (text) content.push({ type: 'text', text })
    this.pending = calls.map((c) => ({ id: this.toolCallId(), name: c.name }))
    calls.forEach((c, i) =>
      content.push({ type: 'toolCall', id: this.pending[i].id, name: c.name, arguments: c.arguments }),
    )
    return this.assistant(content, 'toolUse', 'tool_use')
  }

  ok(output: string, details?: Record<string, unknown>) {
    return this.result(output, false, details)
  }

  fail(output: string, details?: Record<string, unknown>) {
    return this.result(output, true, details)
  }

  /** A failed bash call: Pi appends the exit status to the output. */
  failBash(output: string, exitCode = 1) {
    return this.result(`${output}\n\nCommand exited with code ${exitCode}`, true)
  }

  say(text: string) {
    return this.assistant([{ type: 'text', text }], 'stop', 'end_turn')
  }

  /** The user pressed Escape while the model was streaming. */
  aborted(partialText: string) {
    const content = partialText ? [{ type: 'text', text: partialText }] : []
    return this.assistant(content, 'aborted', undefined, 'Request was aborted')
  }

  providerError(message: string) {
    return this.assistant([], 'error', undefined, message)
  }

  switchModel(provider: string, model: string) {
    this.provider = provider
    this.model = model
    return this.append({ type: 'model_change', provider, modelId: model }, 3000)
  }

  /** `/tree`: continue from an earlier entry and summarize the branch being left. */
  branchFrom(entryId: string, summary: string) {
    const fromId = this.leaf
    this.leaf = entryId
    this.tick(20000)
    return this.append({ type: 'branch_summary', fromId, summary })
  }

  toJsonl(): string {
    return [this.header, ...this.entries].map((e) => JSON.stringify(e)).join('\n') + '\n'
  }

  fileName(): string {
    const stamp = String(this.header.timestamp).replace(/[:.]/g, '-')
    return `${stamp}_${this.id}.jsonl`
  }

  /** Pi persists the system prompt and tool list with the first request. */
  private systemMessage() {
    if (this.systemWritten) return
    this.systemWritten = true
    const sections = {
      preamble:
        'You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.',
      tools:
        '<tools>\n- read: Read file contents\n- bash: Execute bash commands (ls, grep, find, etc.)\n- edit: Make precise file edits with exact text replacement, including multiple disjoint edits in one call\n- write: Create or overwrite files\n\nAdditional tools may be available.\n</tools>',
      rules:
        '<rules>\n- Use bash for file operations like ls, rg, find\n- Use read to examine files instead of cat or sed.\n- Use edit for targeted changes. Batch changes to one file in a single call.\n- Each edits[].oldText must exactly and uniquely match the original file. Keep matches short and non-overlapping; merge nearby changes without including large unchanged regions.\n- Use write only for new files or complete rewrites.\n- Be concise in your responses\n- Show file paths clearly when working with files\n</rules>',
      project_context: `<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="${this.cwd}/AGENTS.md">\n${this.agentsMd}\n</project_instructions>\n</project_context>`,
      cwd: `<cwd>\n${this.cwd}\n</cwd>`,
    }
    this.contextTokens = 2900 + Math.round(JSON.stringify(sections).length / 4)
    this.append(
      {
        type: 'message',
        message: { role: 'system', content: '', sections, toolsAdded: TOOLS_ADDED, timestamp: this.clock },
      },
      5,
    )
  }

  private assistant(
    content: Record<string, unknown>[],
    stopReason: string,
    rawStopReason?: string,
    errorMessage?: string,
  ) {
    const durationMs = Math.round(1800 + this.rand() * 9000)
    this.tick(durationMs)
    const failed = stopReason === 'error'
    const output = failed ? 0 : this.tokens(JSON.stringify(content))
    const cacheRead = failed ? 0 : this.cachedTokens
    const cacheWrite = failed ? 0 : this.contextTokens - this.cachedTokens
    const input = failed ? 0 : 3 + Math.floor(this.rand() * 9)
    const usd = (tokens: number, price: number) => Number(((tokens * price) / 1_000_000).toFixed(6))
    const cost = {
      input: usd(input, PRICE_PER_MILLION.input),
      output: usd(output, PRICE_PER_MILLION.output),
      cacheRead: usd(cacheRead, PRICE_PER_MILLION.cacheRead),
      cacheWrite: usd(cacheWrite, PRICE_PER_MILLION.cacheWrite),
      total: 0,
      totalFromProvider: false,
    }
    cost.total = Number((cost.input + cost.output + cost.cacheRead + cost.cacheWrite).toFixed(6))
    if (!failed) {
      this.contextTokens += output
      this.cachedTokens = this.contextTokens
    }
    const message: Record<string, unknown> = {
      role: 'assistant',
      content,
      api: 'anthropic-messages',
      provider: this.provider,
      model: this.model,
      usage: { input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite, cost },
      stopReason,
      timestamp: this.clock - durationMs,
    }
    if (errorMessage) message.errorMessage = errorMessage
    if (!failed) message.responseId = `msg_01${this.base58(22)}`
    if (rawStopReason) message.rawStopReason = rawStopReason
    message.durationMs = durationMs
    message.thinkingLevel = 'off'
    return this.append({ type: 'message', message }, 0)
  }

  private result(output: string, isError: boolean, details?: Record<string, unknown>) {
    const call = this.pending.shift()
    if (!call) throw new Error('No pending tool call for this result')
    const durationMs = Math.round(call.name === 'bash' ? 150 + this.rand() * 4200 : 2 + this.rand() * 14)
    this.tick(durationMs)
    this.contextTokens += this.tokens(output)
    const message: Record<string, unknown> = {
      role: 'toolResult',
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: 'text', text: output }],
    }
    if (details) message.details = details
    else if (call.name === 'edit' && isError) message.details = {}
    message.isError = isError
    message.durationMs = durationMs
    message.timestamp = this.clock
    return this.append({ type: 'message', message }, 0)
  }

  private append(fields: { type: string } & Record<string, unknown>, advanceMs = 0): string {
    this.tick(advanceMs)
    const { type, ...payload } = fields
    const id = this.hex(8)
    this.entries.push({ type, id, parentId: this.leaf, timestamp: this.iso(), ...payload })
    this.leaf = id
    return id
  }

  private tick(ms: number) {
    this.clock += Math.round(ms)
  }

  private iso() {
    return new Date(this.clock).toISOString()
  }

  private tokens(text: string) {
    return Math.max(1, Math.round(text.length / 4))
  }

  private hex(length: number) {
    let out = ''
    while (out.length < length) out += Math.floor(this.rand() * 16).toString(16)
    return out
  }

  private base58(length: number) {
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    let out = ''
    while (out.length < length) out += alphabet[Math.floor(this.rand() * alphabet.length)]
    return out
  }

  private toolCallId() {
    return `toolu_01${this.base58(22)}`
  }

  /** UUIDv7 layout, like Pi's session ids: 48-bit timestamp, version 7, random tail. */
  private uuid() {
    const ms = this.clock.toString(16).padStart(12, '0')
    const variant = (8 + Math.floor(this.rand() * 4)).toString(16)
    return `${ms.slice(0, 8)}-${ms.slice(8, 12)}-7${this.hex(3)}-${variant}${this.hex(3)}-${this.hex(12)}`
  }
}

export const bash = (command: string): ToolCall => ({ name: 'bash', arguments: { command } })
export const read = (path: string): ToolCall => ({ name: 'read', arguments: { path } })
export const write = (path: string, content: string): ToolCall => ({ name: 'write', arguments: { path, content } })
export const edit = (path: string, oldText: string, newText: string): ToolCall => ({
  name: 'edit',
  arguments: { path, edits: [{ oldText, newText }] },
})

export const editOk = (path: string) => `Successfully replaced 1 block(s) in ${path}.`
export const editMiss = (path: string) =>
  `Could not find the exact text in ${path}. The old text must match exactly including all whitespace and newlines.`
export const writeOk = (path: string) => `Successfully wrote to ${path}`
