import { describe, expect, test } from 'bun:test'
import { buildReport, type LaneResult, lineOverlap, mergeFindings } from './report.ts'
import type { Citation, Finding, LaneId, Severity } from './types.ts'

function citation(key: string): Citation {
  return { key, at: 0, kind: 'document', title: key, sample: false }
}

function finding(
  lane: LaneId,
  severity: Severity,
  title: string,
  lines: [number, number] | null,
  citations: Citation[] = [],
): Finding {
  return {
    lane,
    severity,
    title,
    lines: lines && { start: lines[0], end: lines[1] },
    why: `why ${title}`,
    fix: `fix ${title}`,
    citations,
  }
}

function laneResult(lane: LaneId, text: string, overrides: Partial<LaneResult> = {}): LaneResult {
  return {
    lane,
    engine: 'agent',
    status: 'finished',
    text,
    citations: [],
    stats: { durationMs: 1000, firstTextMs: 100, messages: 3, chars: text.length },
    ...overrides,
  }
}

describe('mergeFindings', () => {
  test('ranks by severity, then by agreement between lanes, then by line', () => {
    const items = mergeFindings([
      finding('tests', 'low', 'low', [1, 1]),
      finding('security', 'high', 'high late', [40, 40]),
      finding('security', 'high', 'high early', [5, 5]),
      finding('security', 'high', 'high agreed', [30, 30]),
      finding('tests', 'medium', 'tests agree', [30, 30]),
      finding('tests', 'critical', 'critical', null),
    ])

    expect(items.map((item) => [item.rank, item.title])).toEqual([
      [1, 'critical'],
      [2, 'high agreed'],
      [3, 'high early'],
      [4, 'high late'],
      [5, 'low'],
    ])
  })

  test('merges findings from different lanes that point at the same lines', () => {
    const [item] = mergeFindings([
      finding('tests', 'medium', 'cannot control the token', [16, 17], [citation('testing'), citation('shared')]),
      finding('security', 'high', 'guessable token', [16, 17], [citation('secure'), citation('shared')]),
    ])

    expect(item.title).toBe('guessable token')
    expect(item.severity).toBe('high')
    expect(item.lanes).toEqual(['security', 'tests'])
    expect(item.also.map((other) => other.title)).toEqual(['cannot control the token'])
    expect(item.citations.map((entry) => entry.key)).toEqual(['secure', 'shared', 'testing'])
  })

  test('makes the more severe finding the headline, whichever lane it came from', () => {
    const [item] = mergeFindings([
      finding('security', 'low', 'security view', [3, 3]),
      finding('tests', 'critical', 'tests view', [3, 3]),
    ])

    expect(item.title).toBe('tests view')
    expect(item.lanes).toEqual(['tests', 'security'])
  })

  test('keeps findings apart when they share a lane, lack lines, or barely overlap', () => {
    const items = mergeFindings([
      finding('security', 'high', 'same lane a', [10, 10]),
      finding('security', 'high', 'same lane b', [10, 10]),
      finding('security', 'medium', 'no lines a', null),
      finding('tests', 'medium', 'no lines b', null),
      finding('security', 'low', 'one line', [20, 20]),
      finding('tests', 'low', 'whole function', [18, 40]),
    ])

    expect(items).toHaveLength(6)
    expect(items.every((item) => item.also.length === 0)).toBe(true)
  })

  test('merges a finding with only one partner, the closest match', () => {
    const items = mergeFindings([
      finding('security', 'high', 'security', [10, 11]),
      finding('tests', 'medium', 'loose match', [10, 12]),
      finding('tests', 'low', 'exact match', [10, 11]),
    ])

    expect(items.map((item) => [item.title, item.also.map((other) => other.title)])).toEqual([
      ['security', ['exact match']],
      ['loose match', []],
    ])
  })
})

describe('lineOverlap', () => {
  test('is the share of lines the two ranges have in common', () => {
    expect(lineOverlap({ start: 16, end: 17 }, { start: 16, end: 17 })).toBe(1)
    expect(lineOverlap({ start: 16, end: 16 }, { start: 16, end: 17 })).toBe(0.5)
    expect(lineOverlap({ start: 1, end: 2 }, { start: 3, end: 4 })).toBe(0)
    expect(lineOverlap(null, { start: 3, end: 4 })).toBe(0)
  })
})

describe('buildReport', () => {
  const securityText = '### [HIGH] Secret in source\n**Where:** line 7\n**Why:** w\n**Fix:** f\n'
  const testsText = '### [MEDIUM] No failure test\n**Where:** line 30\n**Why:** w\n**Fix:** f\n'

  test('reports each lane with its findings, sources and timing', () => {
    const report = buildReport(
      [
        laneResult('security', securityText, {
          citations: [
            { ...citation('policy'), at: 10 },
            { ...citation('policy'), at: 20 },
            { ...citation('standard'), at: 30 },
          ],
          stats: { durationMs: 4000, firstTextMs: 900, messages: 40, chars: securityText.length },
        }),
        laneResult('tests', testsText, {
          engine: 'chat',
          stats: { durationMs: 6000, firstTextMs: 1500, messages: 25, chars: testsText.length },
        }),
      ],
      6100,
    )

    expect(report.items.map((item) => item.title)).toEqual(['Secret in source', 'No failure test'])
    expect(report.wallMs).toBe(6100)
    expect(report.sequentialMs).toBe(10000)
    expect(report.lanes).toEqual([
      {
        lane: 'security',
        engine: 'agent',
        status: 'finished',
        error: undefined,
        findings: 1,
        unparsed: false,
        sources: 2,
        stats: { durationMs: 4000, firstTextMs: 900, messages: 40, chars: securityText.length },
      },
      {
        lane: 'tests',
        engine: 'chat',
        status: 'finished',
        error: undefined,
        findings: 1,
        unparsed: false,
        sources: 0,
        stats: { durationMs: 6000, firstTextMs: 1500, messages: 25, chars: testsText.length },
      },
    ])
  })

  test('takes no findings from a lane that failed, even if it had written some', () => {
    const report = buildReport(
      [
        laneResult('security', securityText, { status: 'failed', error: 'HTTP 401' }),
        laneResult('tests', testsText),
      ],
      1000,
    )

    expect(report.items.map((item) => item.title)).toEqual(['No failure test'])
    expect(report.lanes[0]).toMatchObject({ status: 'failed', error: 'HTTP 401', findings: 0 })
  })

  test('flags a lane whose text did not follow the format', () => {
    const report = buildReport([laneResult('security', 'I could not find anything specific.')], 1000)

    expect(report.items).toEqual([])
    expect(report.lanes[0].unparsed).toBe(true)
  })
})
