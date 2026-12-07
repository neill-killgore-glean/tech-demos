export const LANE_IDS = ['security', 'tests'] as const
export type LaneId = (typeof LANE_IDS)[number]

/** `agent` and `chat` call Glean. `replay` plays the bundled recording. */
export type LaneEngine = 'agent' | 'chat' | 'replay'
export type RunMode = 'glean' | 'replay'

/** Longest snippet the server accepts, in characters. */
export const MAX_SNIPPET_CHARS = 20_000

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

export type SourceKind = 'document' | 'person' | 'file' | 'other'

/** A source that Glean cited, reduced to what the UI shows. */
export interface Source {
  kind: SourceKind
  title: string
  url?: string
  datasource?: string
}

export interface Citation extends Source {
  /** Identifies the source within a run, so repeat citations of one document collapse. */
  key: string
  /** Offset into the lane's text where the cited passage ends. */
  at: number
  /** True when the citation comes from the bundled recording, not from Glean. */
  sample: boolean
}

export interface LaneStats {
  durationMs: number
  /** Null when the lane ended before any review text arrived. */
  firstTextMs: number | null
  /** Stream messages received from the engine: SSE events, chat response lines, or replayed events. */
  messages: number
  chars: number
}

export interface LineRange {
  start: number
  end: number
}

export interface Finding {
  lane: LaneId
  severity: Severity
  title: string
  lines: LineRange | null
  why: string
  fix: string
  citations: Citation[]
}

export interface ReportItem {
  rank: number
  severity: Severity
  title: string
  lines: LineRange | null
  why: string
  fix: string
  citations: Citation[]
  /** The lane the headline finding came from, then any lane that flagged the same lines. */
  lanes: LaneId[]
  /** Findings from other lanes that point at the same lines as this one. */
  also: Finding[]
}

export interface LaneOutcome {
  lane: LaneId
  engine: LaneEngine
  status: 'finished' | 'failed'
  error?: string
  findings: number
  /** The lane returned text, but none of it followed the findings format. */
  unparsed: boolean
  sources: number
  stats: LaneStats
}

export interface Report {
  items: ReportItem[]
  lanes: LaneOutcome[]
  /** Time from the start of the run until the last lane ended. */
  wallMs: number
  /** What the lanes would have taken one after the other. */
  sequentialMs: number
}

export interface LaneInfo {
  id: LaneId
  engine: LaneEngine
}

export interface AppConfig {
  mode: RunMode
  lanes: LaneInfo[]
  /** Host of GLEAN_SERVER_URL in Glean mode. The token never leaves the server. */
  gleanHost?: string
  /** Why the server is in replay mode, in words the UI can show. */
  replayReason?: string
}

export type ReviewEvent =
  | { type: 'run.started'; mode: RunMode; lanes: LaneInfo[] }
  | { type: 'lane.status'; lane: LaneId; text: string }
  | { type: 'lane.text'; lane: LaneId; text: string }
  | { type: 'lane.citation'; lane: LaneId; citation: Citation }
  | { type: 'lane.finished'; lane: LaneId; stats: LaneStats }
  | { type: 'lane.failed'; lane: LaneId; message: string; stats: LaneStats }
  | { type: 'report'; report: Report }
