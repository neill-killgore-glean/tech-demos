import { describe, expect, test } from 'bun:test'
import { isSampleSnippet, SAMPLE_SNIPPET } from './sample-snippet.ts'

describe('isSampleSnippet', () => {
  test('accepts the sample, whatever the line endings and outer whitespace', () => {
    expect(isSampleSnippet(SAMPLE_SNIPPET)).toBe(true)
    expect(isSampleSnippet(`\n${SAMPLE_SNIPPET.replaceAll('\n', '\r\n')}\n\n`)).toBe(true)
  })

  test('rejects edited code, because the recording describes the sample line by line', () => {
    expect(isSampleSnippet(SAMPLE_SNIPPET.replace('Math.random()', 'crypto.randomUUID()'))).toBe(false)
    expect(isSampleSnippet('const x = 1')).toBe(false)
  })
})
