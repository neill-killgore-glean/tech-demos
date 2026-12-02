import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { PromptEvent, SessionDetail, TimelineEvent, ToolEvent } from '../../shared/types.ts'
import { correctionPhrase, sameCommand } from './flags.ts'
import { readSession, SessionStore } from './store.ts'

const store = new SessionStore()
await store.loadSamples()
const samples = store.chronological().map((stored) => stored.detail)

function byName(name: string): SessionDetail {
  const found = samples.find((session) => session.name === name)
  if (!found) throw new Error(`no sample named ${name}`)
  return found
}

const tools = (events: TimelineEvent[]) => events.filter((event): event is ToolEvent => event.kind === 'tool')
const prompts = (events: TimelineEvent[]) => events.filter((event): event is PromptEvent => event.kind === 'prompt')

describe('a session written by Pi 1.7.0', () => {
  test('pairs tool calls with results and flags the failed edit that was retried', async () => {
    const text = await Bun.file(join(import.meta.dir, 'fixtures', 'pi-1.7.0-real.jsonl')).text()
    const { detail, agentsMd } = readSession('real.jsonl', text, 'upload')

    expect(detail.stats).toMatchObject({ prompts: 2, toolCalls: 4, toolErrors: 2, retries: 1, corrections: 0 })
    expect(detail.events.map((event) => event.kind)).toEqual([
      'marker',
      'marker',
      'prompt',
      'tool',
      'tool',
      'tool',
      'tool',
      'assistant',
      'prompt',
      'assistant',
    ])
    const [bash, read, missedEdit, edit] = tools(detail.events)
    expect(bash.result?.isError).toBe(true)
    expect(bash.result?.text).toContain('Command exited with code')
    expect(read.result?.isError).toBe(false)
    expect(missedEdit.result?.text).toContain('Could not find the exact text')
    expect(edit.retry?.ofEventId).toBe(missedEdit.id)
    expect(agentsMd).toBeNull()
  })

  test('rejects a file that is not a Pi session', () => {
    expect(() => readSession('notes.jsonl', '{"hello":"world"}\n', 'upload')).toThrow('Not a Pi session file')
  })
})

describe('bundled samples', () => {
  test('all seven load, oldest first', () => {
    expect(samples.map((session) => session.name)).toEqual([
      'Rate limit POST /ingest',
      'Flaky cursor pagination test',
      'Review PR #212',
      'Release 0.9.0',
      'Review PR #219',
      'Release 0.9.1',
      'Review PR #224',
    ])
  })

  test('corrections are flagged by phrasing and after an interruption', () => {
    const first = prompts(byName('Rate limit POST /ingest').events).filter((prompt) => prompt.correction)
    expect(first.map((prompt) => prompt.correction?.matched)).toEqual(['we use bun in this repo, not npm', "I didn't ask"])

    const flaky = byName('Flaky cursor pagination test')
    const afterAbort = prompts(flaky.events).find((prompt) => prompt.correction?.reason === 'after-abort')
    expect(afterAbort?.text).toStartWith('stop. explain')
    expect(flaky.stats.aborts).toBe(1)
  })

  test('the opening prompt of a session is never a correction', () => {
    for (const session of samples) expect(prompts(session.events)[0].correction).toBeUndefined()
  })

  test('a retry points at the failed call it repeats, across package runners', () => {
    const calls = tools(byName('Review PR #212').events)
    const failed = calls.find((call) => call.summary.startsWith('npm ci'))
    const retried = calls.find((call) => call.summary.startsWith('bun install'))
    expect(failed?.result?.isError).toBe(true)
    expect(retried?.retry?.ofEventId).toBe(failed?.id)
  })

  test('entries the user rewound past are marked as an abandoned branch', () => {
    const branched = byName('Review PR #219')
    const abandoned = branched.events.filter((event) => event.offBranch)
    expect(abandoned.map((event) => event.kind)).toEqual(['prompt', 'tool', 'assistant'])
    expect(branched.events.some((event) => event.kind === 'marker' && event.marker === 'branch_summary')).toBe(true)
  })

  test('AGENTS.md is recovered from the system prompt of the newest session', () => {
    const agentsMd = store.agentsMd()
    expect(agentsMd?.path).toBe('/Users/sam/code/tidepool/AGENTS.md')
    expect(agentsMd?.content).toStartWith('# Tidepool')
    expect(agentsMd?.origin).toContain('Review PR #224')
  })
})

describe('flag rules', () => {
  test('correction phrasing', () => {
    expect(correctionPhrase("no, that's the wrong file")).toBeDefined()
    expect(correctionPhrase('why did you delete the test?')).toBeDefined()
    expect(correctionPhrase('revert that and try the other approach')).toBeDefined()
    expect(correctionPhrase('Add a rate limiter to POST /ingest')).toBeUndefined()
    expect(correctionPhrase('looks good, now add tests')).toBeUndefined()
    expect(correctionPhrase('Do not change the public API while you add the limiter')).toBeUndefined()
  })

  test('same command with a different runner still counts as the same command', () => {
    expect(sameCommand('npm test', 'bun test')).toBe(true)
    expect(sameCommand('npm test', 'git status')).toBe(false)
  })
})
