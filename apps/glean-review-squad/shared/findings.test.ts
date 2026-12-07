import { describe, expect, test } from 'bun:test'
import { parseFindings, parseLineRange } from './findings.ts'
import type { Citation } from './types.ts'

function citation(key: string, at: number): Citation {
  return { key, at, kind: 'document', title: key, url: `https://docs.example/${key}`, sample: false }
}

describe('parseFindings', () => {
  test('reads severity, title, lines, why and fix from the requested format', () => {
    const text = [
      '### [CRITICAL] SQL built by string interpolation',
      '**Where:** line 11',
      '**Why:** The email goes straight into the query.',
      '**Fix:** Bind the value.',
      '',
      '### [low] Unused import',
      '**Where:** lines 2-3',
      '**Why:** Dead code.',
      '**Fix:** Remove it.',
    ].join('\n')

    const { findings, unparsed } = parseFindings('security', text, [])

    expect(unparsed).toBe(false)
    expect(findings).toEqual([
      {
        lane: 'security',
        severity: 'critical',
        title: 'SQL built by string interpolation',
        lines: { start: 11, end: 11 },
        why: 'The email goes straight into the query.',
        fix: 'Bind the value.',
        citations: [],
      },
      {
        lane: 'security',
        severity: 'low',
        title: 'Unused import',
        lines: { start: 2, end: 3 },
        why: 'Dead code.',
        fix: 'Remove it.',
        citations: [],
      },
    ])
  })

  test('keeps a fenced code block inside the fix, even when its lines look like headings or labels', () => {
    const text = [
      '### [HIGH] Secret in source',
      '**Where:** line 7',
      '**Why:** Anyone with repo access can sign tokens.',
      '**Fix:** Read it at startup.',
      '',
      '```ts',
      '// [LOW] not a finding',
      '### [MEDIUM] not a finding either',
      'const why = "Why: still code"',
      '```',
    ].join('\n')

    const { findings } = parseFindings('security', text, [])

    expect(findings).toHaveLength(1)
    expect(findings[0].why).toBe('Anyone with repo access can sign tokens.')
    expect(findings[0].fix).toContain('### [MEDIUM] not a finding either')
    expect(findings[0].fix).toContain('const why = "Why: still code"')
  })

  test('accepts headings without marks, with bold, and with numbering', () => {
    const text = [
      '[HIGH] Plain heading',
      'Where: line 1',
      '**[MEDIUM] Bold heading**',
      '- **Where**: line 2',
      '2. [LOW] Numbered heading',
      '**Where:** line 3',
    ].join('\n')

    const { findings } = parseFindings('tests', text, [])

    expect(findings.map((finding) => [finding.severity, finding.title, finding.lines?.start])).toEqual([
      ['high', 'Plain heading', 1],
      ['medium', 'Bold heading', 2],
      ['low', 'Numbered heading', 3],
    ])
  })

  test('does not read prose that mentions a severity as a finding', () => {
    const text = 'High risk overall.\n\nCritical: nothing else to add.\n### Summary\nLooks fine.'

    const { findings, unparsed } = parseFindings('security', text, [])

    expect(findings).toEqual([])
    expect(unparsed).toBe(true)
  })

  test('treats "No findings." and empty text as a clean result, not as unparsed', () => {
    expect(parseFindings('tests', 'No findings.', [])).toEqual({ findings: [], unparsed: false })
    expect(parseFindings('tests', '  \n', [])).toEqual({ findings: [], unparsed: false })
  })

  test('attaches each citation to the finding whose text it falls in, once per source', () => {
    const first = '### [HIGH] First\n**Why:** a.\n'
    const second = '### [LOW] Second\n**Why:** b.\n'
    const text = `Preamble.\n${first}${second}`
    const firstStart = text.indexOf('### [HIGH]')
    const secondStart = text.indexOf('### [LOW]')

    const { findings } = parseFindings('security', text, [
      citation('preamble', firstStart),
      citation('doc-a', firstStart + 10),
      citation('doc-a', firstStart + 20),
      citation('boundary', secondStart),
      citation('doc-b', text.length),
    ])

    expect(findings[0].citations.map((entry) => entry.key)).toEqual(['doc-a', 'boundary'])
    expect(findings[1].citations.map((entry) => entry.key)).toEqual(['doc-b'])
  })
})

describe('parseLineRange', () => {
  test.each([
    ['line 12', { start: 12, end: 12 }],
    ['lines 12-14', { start: 12, end: 14 }],
    ['Lines 12 – 14 in the handler', { start: 12, end: 14 }],
    ['lines 16 and 17', { start: 16, end: 17 }],
    ['lines 14 to 12', { start: 12, end: 14 }],
    ['the whole file', null],
    ['line 0', null],
  ])('%s', (where, expected) => {
    expect(parseLineRange(where)).toEqual(expected)
  })
})
