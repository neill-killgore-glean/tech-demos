import { useCallback, useEffect, useReducer, useRef } from 'react'
import { streamReview } from '@/lib/review-stream'
import { INITIAL_STATE, type ReviewAction, reviewReducer } from './review-state'

const ENDED_EARLY = 'The review ended before the report arrived. Check the server log, then run it again.'

/** Reads one run to its end and says how it ended, if it did not end with a report. */
async function follow(
  code: string,
  signal: AbortSignal,
  onEvent: (action: ReviewAction) => void,
): Promise<ReviewAction | null> {
  let reported = false
  try {
    for await (const event of streamReview(code, signal)) {
      if (signal.aborted) break
      reported ||= event.type === 'report'
      onEvent({ type: 'event', event })
    }
  } catch (error) {
    if (signal.aborted) return { type: 'stop' }
    return { type: 'fail', message: error instanceof Error ? error.message : String(error) }
  }
  if (signal.aborted) return { type: 'stop' }
  return reported ? null : { type: 'fail', message: ENDED_EARLY }
}

/** Runs one review at a time and keeps what the two lanes and the lead have sent so far. */
export function useReview() {
  const [state, dispatch] = useReducer(reviewReducer, INITIAL_STATE)
  const running = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    running.current?.abort()
  }, [])

  const start = useCallback(async (code: string) => {
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    dispatch({ type: 'start' })

    // A run that was replaced by a newer one must not write over the newer run's state.
    const isCurrent = () => running.current === controller
    const ending = await follow(code, controller.signal, (action) => {
      if (isCurrent()) dispatch(action)
    })
    if (ending && isCurrent()) dispatch(ending)
  }, [])

  useEffect(() => () => running.current?.abort(), [])

  return { state, start, stop }
}
