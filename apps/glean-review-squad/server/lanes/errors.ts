import { GleanBaseError, HTTPClientError, PlatformProblemDetailError } from '@gleanwork/api-client/models/errors'
import { LaneError } from './types.ts'

const MAX_DETAIL = 300

function hintForStatus(status: number): string {
  if (status === 401) return ' Check GLEAN_API_TOKEN.'
  if (status === 403) return ' Check that the token may use this API and act for this user.'
  if (status === 404) return ' Check GLEAN_SERVER_URL and the agent id.'
  if (status === 429) return ' Glean is rate limiting this token. Wait a few seconds, then run the review again.'
  return ''
}

/** Turns anything thrown by the SDK into a message fit for the browser: what failed and what to check. */
export function describeGleanError(error: unknown, target: string): LaneError {
  if (error instanceof LaneError) return error
  if (error instanceof PlatformProblemDetailError) {
    return new LaneError(
      `Glean rejected the request to ${target} (HTTP ${error.status}). ${error.title}: ${error.detail}${hintForStatus(error.status)}`,
    )
  }
  if (error instanceof GleanBaseError) {
    return new LaneError(
      `Glean rejected the request to ${target} (HTTP ${error.statusCode}).${hintForStatus(error.statusCode)}`,
    )
  }
  const detail = (error instanceof Error ? error.message : String(error)).slice(0, MAX_DETAIL)
  if (error instanceof HTTPClientError) {
    return new LaneError(
      `Could not reach Glean for the request to ${target}. Check GLEAN_SERVER_URL and the network. The HTTP client said: ${detail}`,
    )
  }
  return new LaneError(`The request to ${target} failed. ${detail}`)
}
