import { describe, expect, test } from 'bun:test'
import { applyPatch } from 'diff'
import { agentsMdPatch, mergeAgentsMd } from '../../shared/agents-diff.ts'
import { SessionStore } from '../sessions/store.ts'
import { runCoach } from './coach.ts'
import { numberSessions, resolveRef } from './evidence.ts'
import { heuristicCoach } from './heuristic.ts'

const store = new SessionStore()
await store.loadSamples()
const details = store.chronological().map((stored) => stored.detail)
const sessions = numberSessions(details)
const result = await runCoach({
  sessions: details,
  agentsMd: '',
  engine: { status: { mode: 'heuristic', reason: 'no key' } },
  onProgress: () => {},
})

describe('offline heuristic on the bundled samples', () => {
  test('is labeled as the heuristic and carries the reason', () => {
    expect(result.engine).toBe('heuristic')
    expect(result.fallbackReason).toBe('no key')
    expect(result.model).toBeUndefined()
  })

  test('ranks the five recurring patterns', () => {
    expect(result.suggestions.map((item) => [item.rank, item.kind, item.title])).toEqual([
      [1, 'agents-md', 'Use bun, not npm'],
      [2, 'agents-md', 'Never commit or push unless asked'],
      [3, 'agents-md', 'Read a file before the first edit'],
      [4, 'prompt-template', 'Prompt template /review-pr'],
      [5, 'skill', 'Skill stub: release'],
    ])
    expect(result.suggestions.map((item) => item.targetPath)).toEqual([
      'AGENTS.md',
      'AGENTS.md',
      'AGENTS.md',
      '.pi/prompts/review-pr.md',
      '.pi/skills/release/SKILL.md',
    ])
  })

  test('every suggestion cites excerpts from at least two sessions, and each ref resolves to that excerpt', () => {
    for (const suggestion of result.suggestions) {
      expect(suggestion.evidence.length).toBeGreaterThanOrEqual(2)
      expect(suggestion.sessionCount).toBeGreaterThanOrEqual(2)
      for (const evidence of suggestion.evidence) {
        expect(resolveRef(sessions, evidence.ref)).toEqual(evidence)
      }
    }
  })

  test('excerpts are the text from the log', () => {
    const [runner, commit] = result.suggestions
    expect(runner.evidence.some((item) => item.text.includes('npm error Missing script: "test"'))).toBe(true)
    expect(commit.evidence.some((item) => item.text.startsWith("I didn't ask you to commit."))).toBe(true)
    expect(commit.evidence.some((item) => item.label === 'bash ok' && item.text.includes('git commit'))).toBe(true)
  })

  test('the prompt template takes the PR url as an argument', () => {
    const template = result.suggestions[3].content
    expect(template).toContain('argument-hint: "<url>"')
    expect(template).toContain('Review PR $1. Read the full diff')
    expect(template).not.toContain('https://')
  })

  test('the skill stub lists the release steps in order', () => {
    const steps = result.suggestions[4].content.split('\n').filter((line) => /^\d+\. /.test(line))
    expect(steps.map((line) => line.replace(/^\d+\. /, '').split(' ').slice(0, 2).join(' '))).toEqual([
      '`bun run',
      '`bun test`',
      'Edit `CHANGELOG.md`',
      'Edit `package.json`',
      '`git commit',
      '`git tag',
      '`git push',
      '`gh release',
    ])
  })

  test('a pattern seen in one session is reported in notes, not suggested', () => {
    expect(result.suggestions.some((item) => item.title === 'Propose before wide changes')).toBe(false)
    expect(result.notes.join(' ')).toContain('"Propose before wide changes"')
  })

  test('a single session yields no suggestions', () => {
    expect(heuristicCoach(numberSessions(details.slice(0, 1))).drafts).toEqual([])
  })

  test('the AGENTS.md suggestions merge into a patch that applies to the recovered file', () => {
    const current = store.agentsMd()?.content ?? ''
    const blocks = result.suggestions.filter((item) => item.kind === 'agents-md').map((item) => item.content)
    const merged = mergeAgentsMd(current, blocks)
    expect(applyPatch(current, agentsMdPatch(current, merged))).toBe(merged)
    expect(merged).toContain('- This project uses `bun`. Do not run `npm` or `npx`.')
    expect(merged.match(/^## Commands$/gm)).toHaveLength(1)
  })
})
