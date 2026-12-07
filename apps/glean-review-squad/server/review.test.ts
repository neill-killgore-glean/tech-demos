import { describe, expect, test } from 'bun:test'
import type { LaneId, ReviewEvent } from '../shared/types.ts'
import { RECORDINGS } from './lanes/recording.ts'
import { replayLane, type Sleep } from './lanes/replay-lane.ts'
import { type LaneChunk, LaneError, type LaneRunner } from './lanes/types.ts'
import { runReview } from './review.ts'

/** Lets the other lane take a turn between events, without waiting in real time. */
const yieldTurn: Sleep = () => new Promise((resolve) => setTimeout(resolve, 0))

function scripted(chunks: LaneChunk[], failWith?: unknown): LaneRunner {
  return {
    engine: 'agent',
    async *run() {
      for (const chunk of chunks) {
        await yieldTurn(0, new AbortController().signal)
        yield chunk
      }
      if (failWith !== undefined) throw failWith
    },
  }
}

async function collect(events: AsyncIterable<ReviewEvent>): Promise<ReviewEvent[]> {
  const all: ReviewEvent[] = []
  for await (const event of events) all.push(event)
  return all
}

function ofType<T extends ReviewEvent['type']>(events: ReviewEvent[], type: T) {
  return events.filter((event): event is Extract<ReviewEvent, { type: T }> => event.type === type)
}

function replayRun() {
  return collect(
    runReview({
      code: 'const x = 1',
      mode: 'replay',
      lanes: {
        security: replayLane(RECORDINGS.security, yieldTurn),
        tests: replayLane(RECORDINGS.tests, yieldTurn),
      },
      signal: new AbortController().signal,
    }),
  )
}

describe('runReview in replay mode', () => {
  test('starts the run, streams both lanes, and ends with the report', async () => {
    const events = await replayRun()

    expect(events[0]).toEqual({
      type: 'run.started',
      mode: 'replay',
      lanes: [
        { id: 'security', engine: 'replay' },
        { id: 'tests', engine: 'replay' },
      ],
    })
    expect(events.at(-1)?.type).toBe('report')
    expect(ofType(events, 'lane.finished').map((event) => event.lane).sort()).toEqual(['security', 'tests'])
    expect(ofType(events, 'lane.failed')).toEqual([])
  })

  test('interleaves the lanes instead of running one after the other', async () => {
    const lanes = ofType(await replayRun(), 'lane.text').map((event) => event.lane)
    const firstTests = lanes.indexOf('tests')
    const lastSecurity = lanes.lastIndexOf('security')
    const firstSecurity = lanes.indexOf('security')
    const lastTests = lanes.lastIndexOf('tests')

    expect(firstTests).toBeLessThan(lastSecurity)
    expect(firstSecurity).toBeLessThan(lastTests)
  })

  test('marks every citation as sample data', async () => {
    const citations = ofType(await replayRun(), 'lane.citation')

    expect(citations.length).toBe(9)
    expect(citations.every((event) => event.citation.sample)).toBe(true)
  })

  test('merges the two lanes into one ranked report', async () => {
    const [{ report }] = ofType(await replayRun(), 'report')

    expect(report.items.map((item) => [item.rank, item.severity, item.lanes.join('+')])).toEqual([
      [1, 'critical', 'security'],
      [2, 'high', 'security+tests'],
      [3, 'high', 'security'],
      [4, 'high', 'tests'],
      [5, 'high', 'tests'],
      [6, 'medium', 'security'],
      [7, 'medium', 'security'],
      [8, 'low', 'tests'],
    ])
    expect(report.items[1].title).toBe('Reset token is guessable and never expires')
    expect(report.items[1].also.map((finding) => finding.title)).toEqual([
      'Token creation cannot be controlled from a test',
    ])
    expect(report.items[1].citations).toHaveLength(2)
    expect(report.lanes.map((lane) => [lane.lane, lane.findings, lane.sources, lane.stats.messages])).toEqual([
      ['security', 5, 5, RECORDINGS.security.length],
      ['tests', 4, 4, RECORDINGS.tests.length],
    ])
  })
})

describe('runReview', () => {
  const finding = '### [HIGH] Something\n**Where:** line 3\n**Why:** w\n**Fix:** f\n'

  function run(lanes: Record<LaneId, LaneRunner>, now?: () => number) {
    return collect(
      runReview({ code: 'x', mode: 'glean', lanes, signal: new AbortController().signal, now }),
    )
  }

  test('keeps the other lane going when one fails, and says why it failed', async () => {
    const events = await run({
      security: scripted([{ text: 'partial ' }], new LaneError('Glean rejected the request (HTTP 401).')),
      tests: scripted([{ text: finding }]),
    })

    const [failed] = ofType(events, 'lane.failed')
    expect(failed).toMatchObject({ lane: 'security', message: 'Glean rejected the request (HTTP 401).' })
    expect(ofType(events, 'lane.finished').map((event) => event.lane)).toEqual(['tests'])

    const [{ report }] = ofType(events, 'report')
    expect(report.items.map((item) => item.title)).toEqual(['Something'])
    expect(report.lanes.map((lane) => lane.status)).toEqual(['failed', 'finished'])
  })

  test('does not pass the text of an unexpected error on to the browser', async () => {
    const original = console.error
    console.error = () => {}
    try {
      const events = await run({
        security: scripted([], new TypeError('secret-internal-detail')),
        tests: scripted([{ text: finding }]),
      })
      const [failed] = ofType(events, 'lane.failed')
      expect(failed.message).not.toContain('secret-internal-detail')
      expect(failed.message).toContain('server log')
    } finally {
      console.error = original
    }
  })

  test('places citations in the lane text and counts messages, characters and time', async () => {
    const source = { kind: 'document' as const, title: 'Standard', url: 'https://docs.example/standard' }
    let clock = 0
    const events = await run(
      {
        security: scripted([
          { status: 'Searching' },
          { text: 'abcde', citations: [{ source, offset: 2 }] },
          { text: 'fgh', citations: [{ source }] },
        ]),
        tests: scripted([]),
      },
      () => (clock += 10),
    )

    expect(ofType(events, 'lane.status')).toEqual([{ type: 'lane.status', lane: 'security', text: 'Searching' }])
    expect(ofType(events, 'lane.citation').map((event) => event.citation)).toEqual([
      { ...source, key: 'https://docs.example/standard', at: 2, sample: false },
      { ...source, key: 'https://docs.example/standard', at: 8, sample: false },
    ])
    const security = ofType(events, 'lane.finished').find((event) => event.lane === 'security')
    expect(security?.stats).toMatchObject({ messages: 3, chars: 8 })
    expect(security?.stats.firstTextMs).toBeGreaterThan(0)
    expect(security?.stats.durationMs).toBeGreaterThan(security?.stats.firstTextMs ?? 0)
  })
})
