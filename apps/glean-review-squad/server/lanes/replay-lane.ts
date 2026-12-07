import { chunksFromAgentEvents } from './agent-lane.ts'
import type { RecordedEvent } from './recording.ts'
import { LaneError, type LaneRunner } from './types.ts'

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>

const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const stopped = () => {
      clearTimeout(timer)
      reject(new LaneError('The review was stopped.'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stopped)
      resolve()
    }, ms)
    signal.addEventListener('abort', stopped, { once: true })
  })

/**
 * A lane that plays a recording back at its recorded pace. The events go
 * through the same mapping as a live agent run, so replay exercises that code.
 * The prompt is ignored: a recording cannot review code it has not seen.
 */
export function replayLane(recording: RecordedEvent[], sleep: Sleep = realSleep): LaneRunner {
  return {
    engine: 'replay',
    run(_prompt, signal) {
      async function* events() {
        for (const { delayMs, event } of recording) {
          if (signal.aborted) throw new LaneError('The review was stopped.')
          await sleep(delayMs, signal)
          yield event
        }
      }
      return chunksFromAgentEvents(events())
    },
  }
}
