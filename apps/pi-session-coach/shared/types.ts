/** Types shared by the Bun server and the React client. No runtime imports here. */

export type SessionSource = 'sample' | 'upload' | 'directory'

export interface SessionStats {
  prompts: number
  toolCalls: number
  toolErrors: number
  retries: number
  corrections: number
  aborts: number
  durationMs: number
  totalTokens: number
  costUsd: number
  models: string[]
}

export interface SessionSummary {
  id: string
  name: string
  cwd: string
  project: string
  startedAt: string
  endedAt: string
  source: SessionSource
  fileName: string
  stats: SessionStats
}

interface EventBase {
  /** Unique within the session. */
  id: string
  /** 1-based position in the session, used in refs such as `s2:e14`. */
  ordinal: number
  /** `id` of the Pi session entry this event came from. */
  entryId: string
  timestamp: string
  /** True when the entry is not on the path from the root to the active leaf. */
  offBranch: boolean
}

export type CorrectionReason = 'after-abort' | 'phrasing'

export interface PromptEvent extends EventBase {
  kind: 'prompt'
  text: string
  correction?: { reason: CorrectionReason; matched?: string }
}

export interface AssistantEvent extends EventBase {
  kind: 'assistant'
  text: string
  model: string
  stopReason: string
  errorMessage?: string
  /** This turn is the model request repeated after a provider error. */
  retryOfError?: boolean
}

export interface ToolEvent extends EventBase {
  kind: 'tool'
  toolName: string
  /** One line: the command for bash, the path for file tools. */
  summary: string
  /** Path or normalized command, used to match retries. */
  target: string
  args: string
  result?: { isError: boolean; text: string; durationMs?: number }
  retry?: { ofEventId: string; ofOrdinal: number }
}

/** A `!command` the user ran themselves. */
export interface BashEvent extends EventBase {
  kind: 'bash'
  command: string
  output: string
  exitCode: number | null
}

export type MarkerType =
  | 'model_change'
  | 'thinking_level_change'
  | 'compaction'
  | 'branch_summary'
  | 'session_name'
  | 'label'
  | 'custom'

export interface MarkerEvent extends EventBase {
  kind: 'marker'
  marker: MarkerType
  text: string
}

export type TimelineEvent = PromptEvent | AssistantEvent | ToolEvent | BashEvent | MarkerEvent

export interface SessionDetail extends SessionSummary {
  events: TimelineEvent[]
}

export interface AgentsMdFile {
  path: string
  content: string
  /** Where the content came from, shown in the UI. */
  origin: string
}

export type EngineStatus =
  | { mode: 'pi'; model: string }
  | { mode: 'heuristic'; reason: string }

export interface AppState {
  sessions: SessionSummary[]
  usingSamples: boolean
  engine: EngineStatus
  agentsMd: AgentsMdFile | null
}

export interface LoadResult {
  added: number
  skipped: { name: string; reason: string }[]
  state: AppState
}

export type SuggestionKind = 'agents-md' | 'prompt-template' | 'skill'

export interface Evidence {
  /** `s<session>:e<ordinal>`, as cited by the coach. */
  ref: string
  sessionId: string
  sessionName: string
  eventId: string
  label: string
  text: string
  timestamp: string
}

export interface Suggestion {
  id: string
  rank: number
  kind: SuggestionKind
  title: string
  rationale: string
  /** File the content belongs in, relative to the project root. */
  targetPath: string
  content: string
  evidence: Evidence[]
  /** Distinct sessions the evidence comes from. */
  sessionCount: number
}

export interface CoachResult {
  engine: 'pi' | 'heuristic'
  model?: string
  /** Set when the Pi agent was tried and the heuristic took over. */
  fallbackReason?: string
  generatedAt: string
  sessionCount: number
  suggestions: Suggestion[]
  notes: string[]
}

export type CoachStreamMessage =
  | { type: 'progress'; message: string }
  | { type: 'result'; result: CoachResult }
  | { type: 'error'; message: string }
