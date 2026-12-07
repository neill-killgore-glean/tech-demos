import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFindings } from '../../shared/findings.ts'
import { SAMPLE_SNIPPET } from '../../shared/sample-snippet.ts'
import { type Citation, LANE_IDS, type LaneId } from '../../shared/types.ts'
import { RECORDINGS } from './recording.ts'
import { replayLane, type Sleep } from './replay-lane.ts'
import { type LaneChunk, LaneError } from './types.ts'

const PUBLIC_DIR = join(import.meta.dir, '..', '..', 'public')
const noSleep: Sleep = async () => {}

async function collect(chunks: AsyncIterable<LaneChunk>): Promise<LaneChunk[]> {
  const all: LaneChunk[] = []
  for await (const chunk of chunks) all.push(chunk)
  return all
}

/** Rebuilds the lane text and its citations the way the review run does. */
function assemble(chunks: LaneChunk[]): { text: string; citations: Citation[] } {
  let text = ''
  const citations: Citation[] = []
  for (const chunk of chunks) {
    const start = text.length
    text += chunk.text ?? ''
    for (const { source, offset } of chunk.citations ?? []) {
      citations.push({
        ...source,
        key: source.url ?? source.title,
        at: offset === undefined ? text.length : start + offset,
        sample: true,
      })
    }
  }
  return { text, citations }
}

async function replay(lane: LaneId) {
  const chunks = await collect(replayLane(RECORDINGS[lane], noSleep).run('', new AbortController().signal))
  return { chunks, ...assemble(chunks) }
}

describe('replay lane', () => {
  test('plays every recorded event, in order, at the recorded pace', async () => {
    const recording = RECORDINGS.security
    const waits: number[] = []
    const sleep: Sleep = async (ms) => {
      waits.push(ms)
    }

    const chunks = await collect(replayLane(recording, sleep).run('', new AbortController().signal))

    expect(chunks).toHaveLength(recording.length)
    expect(waits).toEqual(recording.map((entry) => entry.delayMs))
    expect(chunks.map((chunk) => chunk.text)).toEqual(
      recording.map(({ event }) =>
        event.event === 'message' ? event.data.messages[0].content?.[0].text : undefined,
      ),
    )
  })

  test('stops with a lane error when the run is aborted', async () => {
    const stop = new AbortController()
    const sleep: Sleep = async () => {}
    const run = replayLane(RECORDINGS.tests, sleep).run('', stop.signal)[Symbol.asyncIterator]()

    expect((await run.next()).done).toBe(false)
    stop.abort()

    await expect(run.next()).rejects.toBeInstanceOf(LaneError)
  })

  test('waits in real time by default, and an abort ends the wait', async () => {
    const stop = new AbortController()
    const run = replayLane([{ ...RECORDINGS.tests[0], delayMs: 60_000 }]).run('', stop.signal)
    const first = run[Symbol.asyncIterator]().next()
    setTimeout(() => stop.abort(), 10)

    await expect(first).rejects.toBeInstanceOf(LaneError)
  })
})

describe('recordings', () => {
  const sampleLines = SAMPLE_SNIPPET.split('\n').length

  test.each([
    ['security', 5],
    ['tests', 4],
  ] as const)('%s replays as %i complete findings about the sample', async (lane, count) => {
    const { text, citations } = await replay(lane)
    const { findings, unparsed } = parseFindings(lane, text, citations)

    expect(unparsed).toBe(false)
    expect(findings).toHaveLength(count)
    expect(text).not.toContain('[[cite:')
    for (const finding of findings) {
      expect(finding.why).not.toBe('')
      expect(finding.fix).not.toBe('')
      expect(finding.why).not.toContain('**Fix:**')
      expect(finding.lines).not.toBeNull()
      expect(finding.lines?.end).toBeLessThanOrEqual(sampleLines)
      expect(finding.citations).toHaveLength(1)
    }
  })

  test('cites only sample documents that ship with the app, at sections that exist', async () => {
    for (const lane of LANE_IDS) {
      const { citations } = await replay(lane)
      expect(citations.length).toBeGreaterThan(0)

      for (const citation of citations) {
        const [path, anchor] = (citation.url ?? '').split('#')
        expect(path.startsWith('/sample-docs/')).toBe(true)
        const file = join(PUBLIC_DIR, path)
        expect(existsSync(file)).toBe(true)
        expect(readFileSync(file, 'utf8')).toContain(`id="${anchor}"`)
      }
    }
  })
})
