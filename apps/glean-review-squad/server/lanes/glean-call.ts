import type { RetryConfig } from '@gleanwork/api-client/lib/retries.js'

/** How both Glean engines make their one request per run. */
export interface GleanCallSettings {
  /** Email of the user to act as. Global tokens need it; user-scoped tokens do not. */
  actAs?: string
  /** Replaced in tests, where waiting seconds between attempts would only slow them down. */
  retries?: RetryConfig
}

/**
 * Glean answers HTTP 429 when a token exceeds its rate limit, and a review
 * starts its two requests at the same moment. A rate-limited request is
 * therefore retried for about twelve seconds before the lane gives up. Nothing
 * else is retried: a second attempt would not fix a bad token or a missing agent.
 */
const RATE_LIMIT_RETRIES: RetryConfig = {
  strategy: 'backoff',
  backoff: { initialInterval: 2000, maxInterval: 5000, exponent: 1, maxElapsedTime: 12_000 },
  retryConnectionErrors: false,
}

export function callOptions(settings: GleanCallSettings, signal: AbortSignal) {
  return {
    signal,
    retries: settings.retries ?? RATE_LIMIT_RETRIES,
    retryCodes: ['429'],
    ...(settings.actAs ? { headers: { 'X-Glean-ActAs': settings.actAs } } : {}),
  }
}
