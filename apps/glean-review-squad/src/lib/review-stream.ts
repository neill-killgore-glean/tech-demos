import type { AppConfig, ReviewEvent } from '@shared/types'
import { EventSourceParserStream } from 'eventsource-parser/stream'

const UNREACHABLE = 'Could not reach the local API. Check that `bun run dev` is still running, then try again.'

async function errorFrom(response: Response): Promise<Error> {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return new Error(payload?.error ?? `The request failed (HTTP ${response.status}).`)
}

export async function fetchConfig(signal: AbortSignal): Promise<AppConfig> {
  let response: Response
  try {
    response = await fetch('/api/config', { signal })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(UNREACHABLE)
  }
  if (!response.ok) throw await errorFrom(response)
  return (await response.json()) as AppConfig
}

/**
 * Starts a review and yields its events as the server sends them. The request
 * carries the snippet in its body, so this reads a streamed `fetch` response
 * rather than using `EventSource`, which can only send GET.
 */
export async function* streamReview(code: string, signal: AbortSignal): AsyncGenerator<ReviewEvent> {
  let response: Response
  try {
    response = await fetch('/api/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ code }),
      signal,
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(UNREACHABLE)
  }
  if (!response.ok || !response.body) throw await errorFrom(response)

  const reader = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      yield JSON.parse(value.data) as ReviewEvent
    }
  } finally {
    reader.releaseLock()
  }
}
