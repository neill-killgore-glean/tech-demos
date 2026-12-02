import type { AppState, CoachResult, CoachStreamMessage, LoadResult, SessionDetail } from '@shared/types'

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the local API. Is `bun run dev` still running?')
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error ?? `Request failed (${response.status})`)
  }
  return (await response.json()) as T
}

export const api = {
  state: () => request<AppState>('/api/state'),
  session: (id: string) => request<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),
  upload: (files: { name: string; text: string }[]) => request<LoadResult>('/api/sessions/upload', { files }),
  loadDirectory: (path: string) => request<LoadResult>('/api/sessions/directory', { path }),
  reset: () => request<LoadResult>('/api/sessions/reset', {}),
}

/** Runs the coach. Progress lines arrive as the server streams them. */
export async function streamCoach(
  agentsMd: string,
  onProgress: (message: string) => void,
  signal: AbortSignal,
): Promise<CoachResult> {
  const response = await fetch('/api/coach', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentsMd }),
    signal,
  })
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error ?? `Coach request failed (${response.status})`)
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  let result: CoachResult | undefined
  for (;;) {
    const { value, done } = await reader.read()
    buffered += value ?? ''
    const lines = buffered.split('\n')
    buffered = done ? '' : (lines.pop() ?? '')
    for (const line of lines) {
      if (!line.trim()) continue
      const message = JSON.parse(line) as CoachStreamMessage
      switch (message.type) {
        case 'progress':
          onProgress(message.message)
          break
        case 'result':
          result = message.result
          break
        case 'error':
          throw new Error(message.message)
        default: {
          const unknown: never = message
          throw new Error(`Unexpected coach message: ${JSON.stringify(unknown)}`)
        }
      }
    }
    if (done) break
  }
  if (!result) throw new Error('The coach stopped without returning a result.')
  return result
}
