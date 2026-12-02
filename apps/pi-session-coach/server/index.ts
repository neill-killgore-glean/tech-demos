import { existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import type { AppState, CoachStreamMessage, LoadResult } from '../shared/types.ts'
import { runCoach } from './coach/coach.ts'
import { type Engine, resolveEngine } from './coach/engine.ts'
import { type LoadOutcome, SessionStore } from './sessions/store.ts'

const PORT = Number(process.env.PI_COACH_API_PORT ?? process.env.PORT ?? 8787)
const DIST = join(import.meta.dir, '..', 'dist')
const ENGINE_TTL_MS = 30_000
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

const store = new SessionStore()
await store.loadSamples()

let engineCache: { at: number; engine: Promise<Engine> } | undefined

function engine(): Promise<Engine> {
  if (!engineCache || Date.now() - engineCache.at > ENGINE_TTL_MS) {
    engineCache = { at: Date.now(), engine: resolveEngine() }
  }
  return engineCache.engine
}

async function appState(): Promise<AppState> {
  return {
    sessions: store.summaries(),
    usingSamples: store.usingSamples,
    engine: (await engine()).status,
    agentsMd: store.agentsMd(),
  }
}

function fail(status: number, message: string): Response {
  return Response.json({ error: message }, { status })
}

/**
 * Browsers cannot send a cross-site JSON POST without a CORS preflight, which
 * this server never answers. Requiring JSON keeps other sites from driving it.
 */
async function jsonBody(request: Request): Promise<Record<string, unknown> | Response> {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return fail(415, 'Send JSON with content-type: application/json')
  }
  try {
    const body: unknown = await request.json()
    if (typeof body !== 'object' || body === null) return fail(400, 'Expected a JSON object')
    return body as Record<string, unknown>
  } catch {
    return fail(400, 'Body is not valid JSON')
  }
}

async function loadResult(outcome: LoadOutcome): Promise<LoadResult> {
  return { ...outcome, state: await appState() }
}

async function upload(request: Request): Promise<Response> {
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const files = Array.isArray(body.files) ? body.files : []
  const valid = files.filter(
    (file): file is { name: string; text: string } =>
      typeof file?.name === 'string' && typeof file?.text === 'string',
  )
  if (valid.length === 0) return fail(400, 'No files in the request')
  return Response.json(await loadResult(store.addFiles(valid, 'upload')))
}

async function loadDirectory(request: Request): Promise<Response> {
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  if (typeof body.path !== 'string' || !body.path.trim()) return fail(400, 'Enter a directory path')
  try {
    return Response.json(await loadResult(await store.addDirectory(body.path, 'directory')))
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : String(error))
  }
}

async function coach(request: Request): Promise<Response> {
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const sessions = store.chronological().map((stored) => stored.detail)
  if (sessions.length === 0) return fail(400, 'Load at least one session first')
  const agentsMd = typeof body.agentsMd === 'string' ? body.agentsMd : (store.agentsMd()?.content ?? '')
  const resolved = await engine()

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const send = (message: CoachStreamMessage) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(message)}\n`))
        } catch {
          open = false
        }
      }
      try {
        const result = await runCoach({
          sessions,
          agentsMd,
          engine: resolved,
          signal: request.signal,
          onProgress: (message) => send({ type: 'progress', message }),
        })
        send({ type: 'result', result })
      } catch (error) {
        send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      }
      if (open) controller.close()
    },
  })
  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' },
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
  // A coach run can sit silent for longer than Bun's 10 s default while the model thinks.
  idleTimeout: 0,
  maxRequestBodySize: MAX_UPLOAD_BYTES,
  routes: {
    '/api/state': { GET: async () => Response.json(await appState()) },
    '/api/sessions/upload': { POST: upload },
    '/api/sessions/directory': { POST: loadDirectory },
    '/api/sessions/reset': {
      POST: async () => Response.json(await loadResult(await store.loadSamples())),
    },
    '/api/sessions/:id': {
      GET: (request) => {
        const detail = store.get(request.params.id)
        return detail ? Response.json(detail) : fail(404, 'No such session')
      },
    },
    '/api/coach': { POST: coach },
    '/api/*': () => fail(404, 'Unknown API route'),
  },
  fetch(request) {
    return staticFile(new URL(request.url).pathname)
  },
})

console.log(`pi-session-coach API on http://${server.hostname}:${server.port}`)
