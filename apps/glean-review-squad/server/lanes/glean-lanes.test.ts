import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { Glean } from '@gleanwork/api-client'
import { agentLane } from './agent-lane.ts'
import { chatLane } from './chat-lane.ts'
import type { GleanCallSettings } from './glean-call.ts'
import { type LaneChunk, LaneError } from './types.ts'

/**
 * A stand-in for Glean that speaks the wire formats the SDK expects, so both
 * engines run through the real SDK: request building, auth, response matching
 * and event parsing. It proves the code agrees with the SDK, not with a tenant.
 */

interface Seen {
  path: string
  authorization: string | null
  accept: string | null
  actAs: string | null
  body: unknown
}

type Reply = (request: Request) => Response | Promise<Response>

let seen: Seen[] = []
let reply: Reply = () => new Response('no reply set', { status: 500 })

const standIn = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    seen.push({
      path: new URL(request.url).pathname,
      authorization: request.headers.get('authorization'),
      accept: request.headers.get('accept'),
      actAs: request.headers.get('x-glean-actas'),
      body: await request.clone().json(),
    })
    return reply(request)
  },
})

const credentials = { apiToken: 'test-token', serverURL: `http://127.0.0.1:${standIn.port}` }
const noAbort = () => new AbortController().signal

beforeEach(() => {
  seen = []
})

afterAll(() => standIn.stop(true))

function sse(events: Array<{ event: string; data: unknown }>): Response {
  const body = events
    .map(({ event, data }, index) => `id: ${index + 1}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

function agentMessage(text: string, annotations?: unknown[]) {
  return {
    event: 'message',
    data: { messages: [{ role: 'GLEAN_AI', content: [{ type: 'text', text, annotations }] }] },
  }
}

function problem(status: number, title: string, detail: string): Response {
  return new Response(
    JSON.stringify({
      type: 'https://developers.glean.com/errors/example',
      title,
      status,
      detail,
      code: 'authentication_required',
      request_id: 'req_1',
    }),
    { status, headers: { 'content-type': 'application/problem+json' } },
  )
}

function chatLine(messageType: string, fragments: unknown[], extra: object = {}): string {
  return `${JSON.stringify({ messages: [{ author: 'GLEAN_AI', messageType, fragments, ...extra }] })}\n`
}

function ndjson(lines: string[]): Response {
  return new Response(lines.join(''), { headers: { 'content-type': 'text/plain' } })
}

async function collect(chunks: AsyncIterable<LaneChunk>): Promise<LaneChunk[]> {
  const all: LaneChunk[] = []
  for await (const chunk of chunks) all.push(chunk)
  return all
}

/** Runs a lane that is expected to fail and returns the message of its lane error. */
async function failureOf(chunks: AsyncIterable<LaneChunk>): Promise<string> {
  try {
    await collect(chunks)
  } catch (error) {
    expect(error).toBeInstanceOf(LaneError)
    return (error as LaneError).message
  }
  throw new Error('The lane finished, but it was expected to fail')
}

const securityDoc = {
  type: 'DOCUMENT',
  url: 'https://wiki.example/secure-coding',
  title: 'Secure Coding Standard',
  datasource: 'confluence',
}

describe('agent lane (glean.agents.createRunStream)', () => {
  const lane = () => agentLane(new Glean(credentials), 'agent-123')

  test('posts the prompt to the agent run endpoint with the bearer token', async () => {
    reply = () => sse([agentMessage('ok')])

    await collect(lane().run('Review this snippet', noAbort()))

    expect(seen).toEqual([
      {
        path: '/api/agents/agent-123/runs',
        authorization: 'Bearer test-token',
        accept: 'text/event-stream',
        actAs: null,
        body: {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'Review this snippet' }] }],
          stream: true,
          execution_mode: 'REQUEST_BOUND',
        },
      },
    ])
  })

  test('yields one chunk per message event, with text and cited sources', async () => {
    reply = () =>
      sse([
        agentMessage('### [HIGH] Secret '),
        agentMessage('in source.', [{ type: 'CITATION', sources: [securityDoc], start_index: 0, end_index: 9 }]),
        { event: 'message', data: { messages: [{ role: 'GLEAN_AI' }] } },
        agentMessage(' Done.', [
          { type: 'CITATION', sources: [{ type: 'PERSON', person_id: 'p1', name: 'Ada Lovelace' }], end_index: 400 },
        ]),
      ])

    const chunks = await collect(lane().run('prompt', noAbort()))

    expect(chunks).toEqual([
      { text: '### [HIGH] Secret ', citations: [] },
      {
        text: 'in source.',
        citations: [
          {
            source: {
              kind: 'document',
              title: 'Secure Coding Standard',
              url: 'https://wiki.example/secure-coding',
              datasource: 'confluence',
            },
            offset: 9,
          },
        ],
      },
      { text: '', citations: [] },
      {
        text: ' Done.',
        citations: [{ source: { kind: 'person', title: 'Ada Lovelace', url: undefined }, offset: undefined }],
      },
    ])
  })

  test('fails the lane when the run fails after the stream has started', async () => {
    reply = () =>
      sse([
        agentMessage('partial'),
        {
          event: 'run.failed',
          data: {
            error: {
              type: 'https://developers.glean.com/errors/spend-limit-exceeded',
              title: 'Spend Limit Exceeded',
              status: 403,
              detail: 'The monthly limit is reached.',
              code: 'spend_limit_exceeded',
              request_id: 'req_2',
            },
          },
        },
      ])

    expect(await failureOf(lane().run('prompt', noAbort()))).toBe(
      'Glean stopped the agent run. Spend Limit Exceeded: The monthly limit is reached.',
    )
  })

  test('explains a rejected token', async () => {
    reply = () => problem(401, 'Authentication Required', 'The token is invalid.')

    expect(await failureOf(lane().run('prompt', noAbort()))).toBe(
      'Glean rejected the request to agent agent-123 (HTTP 401). Authentication Required: The token is invalid. Check GLEAN_API_TOKEN.',
    )
  })
})

describe('what both Glean engines share', () => {
  const noRetries = { strategy: 'none' } as const
  const rateLimited = () =>
    new Response('Too many requests', {
      status: 429,
      headers: { 'content-type': 'text/plain', 'retry-after-ms': '5' },
    })
  const lanes = [
    {
      name: 'agent',
      reply: () => sse([agentMessage('ok')]),
      make: (settings?: GleanCallSettings) => agentLane(new Glean(credentials), 'agent-123', settings),
      target: 'agent agent-123',
    },
    {
      name: 'chat',
      reply: () => ndjson([chatLine('CONTENT', [{ text: 'ok' }])]),
      make: (settings?: GleanCallSettings) => chatLane(credentials, settings),
      target: 'Glean chat',
    },
  ]

  for (const lane of lanes) {
    test(`${lane.name}: names the user to act as, which a global token needs`, async () => {
      reply = lane.reply

      await collect(lane.make({ actAs: 'ada@example.com' }).run('prompt', noAbort()))

      expect(seen.map((request) => request.actAs)).toEqual(['ada@example.com'])
    })

    test(`${lane.name}: tries again when Glean rate limits the request`, async () => {
      let attempts = 0
      reply = () => {
        attempts += 1
        return attempts === 1 ? rateLimited() : lane.reply()
      }

      const chunks = await collect(lane.make().run('prompt', noAbort()))

      expect(chunks.map((chunk) => chunk.text).join('')).toBe('ok')
      expect(seen).toHaveLength(2)
    })

    test(`${lane.name}: says so when the rate limit does not lift`, async () => {
      reply = rateLimited

      expect(await failureOf(lane.make({ retries: noRetries }).run('prompt', noAbort()))).toBe(
        `Glean rejected the request to ${lane.target} (HTTP 429). Glean is rate limiting this token. Wait a few seconds, then run the review again.`,
      )
    })

    test(`${lane.name}: does not try again after a server error, so the failure shows at once`, async () => {
      reply = () => new Response('Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })

      await failureOf(lane.make().run('prompt', noAbort()))

      expect(seen).toHaveLength(1)
    })
  }
})

describe('a Glean server that cannot be reached', () => {
  const nowhere = { apiToken: 'test-token', serverURL: 'http://127.0.0.1:9' }

  test('fails the agent lane with what to check', async () => {
    const lane = agentLane(new Glean(nowhere), 'agent-123')

    expect(await failureOf(lane.run('prompt', noAbort()))).toStartWith(
      'Could not reach Glean for the request to agent agent-123. Check GLEAN_SERVER_URL and the network.',
    )
  })

  test('fails the chat lane with what to check', async () => {
    expect(await failureOf(chatLane(nowhere).run('prompt', noAbort()))).toStartWith(
      'Could not reach Glean for the request to Glean chat. Check GLEAN_SERVER_URL and the network.',
    )
  })
})

describe('chat lane (glean.client.chat.createStream)', () => {
  const lane = () => chatLane(credentials)

  test('posts the prompt as a streamed, unsaved chat message with the bearer token', async () => {
    reply = () => ndjson([chatLine('CONTENT', [{ text: 'ok' }])])

    await collect(lane().run('Review this snippet', noAbort()))

    expect(seen).toEqual([
      {
        path: '/rest/api/v1/chat',
        authorization: 'Bearer test-token',
        accept: 'text/plain',
        actAs: null,
        body: {
          messages: [{ author: 'USER', messageType: 'CONTENT', fragments: [{ text: 'Review this snippet' }] }],
          saveChat: false,
          stream: true,
        },
      },
    ])
  })

  test('yields one chunk per response line: progress, text, and inline citations', async () => {
    const citation = {
      sourceDocument: {
        id: 'doc-1',
        title: 'Testing Conventions',
        url: 'https://wiki.example/testing',
        datasource: 'confluence',
      },
    }
    reply = () =>
      ndjson([
        chatLine('UPDATE', [{ text: '**Searching:** ' }, { text: 'testing conventions' }]),
        chatLine('UPDATE', [
          { text: '**Reading:** ' },
          { structuredResults: [{ document: { id: 'd1', title: 'Testing Conventions' } }] },
          { structuredResults: [{ document: { id: 'd2', title: 'Release Checklist' } }] },
        ]),
        chatLine('UPDATE', [], { isStepComplete: true }),
        chatLine('CONTENT', [{ text: '### [HIGH] No failure ' }]),
        chatLine('CONTENT', [{ text: 'test.' }, { citation }, { text: ' More.' }]),
        chatLine('CONTENT', [{ text: ' End.' }], { citations: [citation] }),
        chatLine('CONTROL_FINISH', []),
      ])

    const chunks = await collect(lane().run('prompt', noAbort()))
    const source = {
      kind: 'document' as const,
      title: 'Testing Conventions',
      url: 'https://wiki.example/testing',
      datasource: 'confluence',
    }

    expect(chunks).toEqual([
      { text: '', status: 'Searching: testing conventions', citations: [] },
      { text: '', status: 'Reading: Testing Conventions, Release Checklist', citations: [] },
      { text: '', status: undefined, citations: [] },
      { text: '### [HIGH] No failure ', status: undefined, citations: [] },
      { text: 'test. More.', status: undefined, citations: [{ source, offset: 5 }] },
      { text: ' End.', status: undefined, citations: [{ source }] },
      { text: '', status: undefined, citations: [] },
    ])
  })

  test('delivers lines while the response is still open, before the SDK call returns', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let finished = false
    const encoder = new TextEncoder()
    reply = () =>
      new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode(chatLine('CONTENT', [{ text: 'first' }])))
            await gate
            controller.enqueue(encoder.encode(chatLine('CONTENT', [{ text: ' second' }])))
            finished = true
            controller.close()
          },
        }),
        { headers: { 'content-type': 'text/plain' } },
      )

    const run = lane().run('prompt', noAbort())[Symbol.asyncIterator]()
    const first = await run.next()

    expect(first.value?.text).toBe('first')
    expect(finished).toBe(false)

    release()
    const rest: LaneChunk[] = []
    for (let next = await run.next(); !next.done; next = await run.next()) rest.push(next.value)
    expect(rest.map((chunk) => chunk.text)).toEqual([' second'])
  })

  test('delivers every line exactly once when the whole body arrives at once', async () => {
    const lines = Array.from({ length: 200 }, (_, index) => chatLine('CONTENT', [{ text: `${index} ` }]))
    reply = () => ndjson(lines)

    const chunks = await collect(lane().run('prompt', noAbort()))

    expect(chunks.map((chunk) => chunk.text).join('')).toBe(lines.map((_, index) => `${index} `).join(''))
  })

  test('fails the lane when chat reports an error message', async () => {
    reply = () => ndjson([chatLine('CONTENT', [{ text: 'partial' }]), chatLine('ERROR', [{ text: 'Model unavailable.' }])])

    expect(await failureOf(lane().run('prompt', noAbort()))).toBe('Glean chat reported an error. Model unavailable.')
  })

  test('explains a rejected token', async () => {
    reply = () => new Response('Not allowed', { status: 401, headers: { 'content-type': 'text/plain' } })

    expect(await failureOf(lane().run('prompt', noAbort()))).toBe(
      'Glean rejected the request to Glean chat (HTTP 401). Check GLEAN_API_TOKEN.',
    )
  })

  test('fails the lane on a line that is not a chat response', async () => {
    reply = () => ndjson(['not json\n'])

    expect(await failureOf(lane().run('prompt', noAbort()))).toContain('not a chat response')
  })
})
