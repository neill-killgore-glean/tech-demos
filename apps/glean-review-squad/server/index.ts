import type { BunRequest } from 'bun'
import { existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { isSampleSnippet } from '../shared/sample-snippet.ts'
import { MAX_SNIPPET_CHARS, type ReviewEvent } from '../shared/types.ts'
import { resolveSetup } from './config.ts'
import { runReview } from './review.ts'

const PORT = Number(process.env.REVIEW_SQUAD_API_PORT ?? process.env.PORT ?? 8790)
const DIST = join(import.meta.dir, '..', 'dist')

const setup = resolveSetup(process.env)

function fail(status: number, message: string): Response {
  return Response.json({ error: message }, { status })
}

/**
 * Browsers cannot send a cross-site JSON POST without a CORS preflight, which
 * this server never answers. Requiring JSON keeps other sites from spending
 * the Glean token through a visitor's browser.
 */
async function readCode(request: BunRequest): Promise<string | Response> {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return fail(415, 'Send JSON with content-type: application/json')
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return fail(400, 'Body is not valid JSON')
  }
  const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : undefined
  if (typeof code !== 'string' || code.trim() === '') return fail(400, 'Paste a snippet to review')
  if (code.length > MAX_SNIPPET_CHARS) {
    return fail(413, `The snippet is longer than ${MAX_SNIPPET_CHARS} characters. Review a smaller piece.`)
  }
  return code
}

async function review(request: BunRequest): Promise<Response> {
  const code = await readCode(request)
  if (code instanceof Response) return code
  if (setup.config.mode === 'replay' && !isSampleSnippet(code)) {
    return fail(
      409,
      'Sample replay can only review the bundled sample. Load the sample, or set GLEAN_API_TOKEN and GLEAN_SERVER_URL to review your own code.',
    )
  }

  // Stops both lanes when the browser disconnects or the user presses Stop.
  const stop = new AbortController()
  request.signal.addEventListener('abort', () => stop.abort(), { once: true })

  const encoder = new TextEncoder()
  const frame = (event: ReviewEvent) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
  const events = runReview({ code, mode: setup.config.mode, lanes: setup.lanes, signal: stop.signal })

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await events.next()
        // Once the browser has gone, the stream is closed and late events have nowhere to go.
        if (stop.signal.aborted) return
        if (next.done) controller.close()
        else controller.enqueue(frame(next.value))
      } catch (error) {
        if (stop.signal.aborted) return
        console.error('Review stream failed:', error)
        controller.error(error)
      }
    },
    cancel() {
      stop.abort()
      events.return(undefined).catch(() => {})
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  })
}

function staticFile(pathname: string): Response {
  if (!existsSync(DIST)) {
    return new Response('API only. Run `bun run dev` and open the Vite URL, or `bun run build` first.', {
      status: 404,
    })
  }
  let decoded = '/'
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // A malformed escape falls through to index.html.
  }
  const relative = normalize(decoded).replace(/^([/\\]|\.\.)+/, '')
  const path = join(DIST, relative)
  if (relative && path.startsWith(DIST) && existsSync(path) && !relative.endsWith('/')) {
    return new Response(Bun.file(path))
  }
  return new Response(Bun.file(join(DIST, 'index.html')))
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  // A lane can sit silent for longer than Bun's 10 s default while Glean searches.
  idleTimeout: 0,
  routes: {
    '/api/config': { GET: () => Response.json(setup.config) },
    '/api/review': { POST: review },
    '/api/*': () => fail(404, 'Unknown API route'),
  },
  fetch(request) {
    return staticFile(new URL(request.url).pathname)
  },
})

const mode =
  setup.config.mode === 'glean'
    ? `Glean at ${setup.config.gleanHost}`
    : `sample replay (${setup.config.replayReason})`
console.log(`glean-review-squad API on http://${server.hostname}:${server.port}, ${mode}`)
