import { buildReport, type LaneResult } from '../shared/report.ts'
import {
  type Citation,
  LANE_IDS,
  type LaneId,
  type LaneStats,
  type ReviewEvent,
  type RunMode,
  type Source,
} from '../shared/types.ts'
import { Channel } from './channel.ts'
import { buildLanePrompt } from './lanes/prompts.ts'
import { LaneError, type LaneRunner } from './lanes/types.ts'

export interface ReviewOptions {
  code: string
  mode: RunMode
  lanes: Record<LaneId, LaneRunner>
  signal: AbortSignal
  /** Milliseconds from a monotonic clock. Replaced in tests. */
  now?: () => number
}

function sourceKey(source: Source): string {
  return source.url ?? `${source.kind}:${source.title}`
}

function failureMessage(error: unknown): string {
  if (error instanceof LaneError) return error.message
  console.error('Lane failed unexpectedly:', error)
  return 'The lane stopped because of an unexpected error. The server log has the details.'
}

async function runLane(
  lane: LaneId,
  runner: LaneRunner,
  prompt: string,
  signal: AbortSignal,
  now: () => number,
  emit: (event: ReviewEvent) => void,
): Promise<LaneResult> {
  const startedAt = now()
  let text = ''
  let messages = 0
  let firstTextMs: number | null = null
  const citations: Citation[] = []

  const stats = (): LaneStats => ({
    durationMs: Math.round(now() - startedAt),
    firstTextMs,
    messages,
    chars: text.length,
  })

  try {
    for await (const chunk of runner.run(prompt, signal)) {
      messages += 1
      if (chunk.status) emit({ type: 'lane.status', lane, text: chunk.status })

      const chunkStart = text.length
      if (chunk.text) {
        firstTextMs ??= Math.round(now() - startedAt)
        text += chunk.text
        emit({ type: 'lane.text', lane, text: chunk.text })
      }
      for (const { source, offset } of chunk.citations ?? []) {
        const citation: Citation = {
          ...source,
          key: sourceKey(source),
          at: offset === undefined ? text.length : chunkStart + offset,
          sample: runner.engine === 'replay',
        }
        citations.push(citation)
        emit({ type: 'lane.citation', lane, citation })
      }
    }
  } catch (error) {
    const message = failureMessage(error)
    const result: LaneResult = {
      lane,
      engine: runner.engine,
      status: 'failed',
      error: message,
      text,
      citations,
      stats: stats(),
    }
    emit({ type: 'lane.failed', lane, message, stats: result.stats })
    return result
  }

  const result: LaneResult = { lane, engine: runner.engine, status: 'finished', text, citations, stats: stats() }
  emit({ type: 'lane.finished', lane, stats: result.stats })
  return result
}

/**
 * One review run: both lanes start together, their events interleave as they
 * arrive, and the lead step reports once every lane has ended. A lane that
 * fails does not stop the other one.
 */
export async function* runReview(options: ReviewOptions): AsyncGenerator<ReviewEvent> {
  const now = options.now ?? (() => performance.now())
  const events = new Channel<ReviewEvent>()
  const startedAt = now()

  yield {
    type: 'run.started',
    mode: options.mode,
    lanes: LANE_IDS.map((id) => ({ id, engine: options.lanes[id].engine })),
  }

  const emit = (event: ReviewEvent) => events.push(event)
  Promise.all(
    LANE_IDS.map((lane) =>
      runLane(lane, options.lanes[lane], buildLanePrompt(lane, options.code), options.signal, now, emit),
    ),
  )
    .then((results) => {
      emit({ type: 'report', report: buildReport(results, Math.round(now() - startedAt)) })
      events.close()
    })
    .catch((error: unknown) => events.fail(error))

  yield* events
}
