import type { LaneEngine, Source } from '../../shared/types.ts'

export interface ChunkCitation {
  source: Source
  /** Offset into this chunk's text where the cited passage ends. The end of the chunk when absent. */
  offset?: number
}

/** What one message from an engine's stream contributes to a lane. */
export interface LaneChunk {
  /** Review text to append. */
  text?: string
  /** Progress note, shown while the lane works. Not part of the review. */
  status?: string
  citations?: ChunkCitation[]
}

export interface LaneRunner {
  engine: LaneEngine
  run(prompt: string, signal: AbortSignal): AsyncIterable<LaneChunk>
}

/** A lane failure with a message that is safe and useful to show in the browser. */
export class LaneError extends Error {}
