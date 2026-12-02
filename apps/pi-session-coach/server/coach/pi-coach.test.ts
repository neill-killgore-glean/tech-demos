import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/store.ts'
import { runCoach } from './coach.ts'
import { resolveEngine } from './engine.ts'
import { startStubModel, type StubStep, writeStubAgentDir } from './testing/stub-model.ts'

const suggestion = (evidence: string[]) => ({
  kind: 'agents-md',
  title: 'Use bun, not npm',
  rationale: 'npm test failed in two sessions before the user said to use bun.',
  content: '## Commands\n- Use `bun test`, not `npm test`.',
  evidence,
})
const template = {
  kind: 'prompt-template',
  title: 'Review a PR',
  name: 'Review PR',
  rationale: 'The same review prompt was typed in three sessions.',
  content: '---\ndescription: Review a pull request\n---\nReview PR $1.',
  evidence: ['s3:e4', '[s5:e4]'],
}

let agentDir: string
let sessions: Awaited<ReturnType<typeof loadSessions>>
const savedAgentDir = process.env.PI_CODING_AGENT_DIR

async function loadSessions() {
  const store = new SessionStore()
  await store.loadSamples()
  return store.chronological().map((stored) => stored.detail)
}

async function coachWith(steps: StubStep[]) {
  const stub = startStubModel(steps)
  try {
    await writeStubAgentDir(agentDir, stub.url)
    const engine = await resolveEngine({ PI_COACH_MODEL: 'stub/stub-model' })
    const progress: string[] = []
    const result = await runCoach({ sessions, agentsMd: '', engine, onProgress: (message) => progress.push(message) })
    return { engine, result, progress, requests: stub.requests }
  } finally {
    await stub.server.stop(true)
  }
}

beforeAll(async () => {
  agentDir = await mkdtemp(join(tmpdir(), 'pi-coach-test-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  sessions = await loadSessions()
})

afterAll(async () => {
  if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
  else process.env.PI_CODING_AGENT_DIR = savedAgentDir
  await rm(agentDir, { recursive: true, force: true })
})

describe('Pi agent engine against a scripted model', () => {
  test('the agent reads transcripts, gets bad refs rejected, and its resubmission is ranked', async () => {
    const { engine, result, progress, requests } = await coachWith([
      { tool: { name: 'read', args: { path: 'sessions/s1.md' } } },
      { tool: { name: 'submit_suggestions', args: { suggestions: [suggestion(['s1:e16', 's99:e1'])] } } },
      { tool: { name: 'submit_suggestions', args: { suggestions: [suggestion(['s1:e16', 's2:e6']), template] } } },
    ])

    expect(engine.status).toEqual({ mode: 'pi', model: 'stub/stub-model' })
    expect(result.engine).toBe('pi')
    expect(result.model).toBe('stub/stub-model')
    expect(result.fallbackReason).toBeUndefined()
    expect(result.suggestions.map((item) => [item.rank, item.kind, item.targetPath])).toEqual([
      [1, 'agents-md', 'AGENTS.md'],
      [2, 'prompt-template', '.pi/prompts/review-pr.md'],
    ])
    expect(result.suggestions[0].evidence.map((item) => item.ref)).toEqual(['s1:e16', 's2:e6'])
    expect(result.suggestions[0].evidence[0].text).toContain('npm test')
    expect(result.suggestions[0].sessionCount).toBe(2)
    expect(progress).toContain('Reading sessions/s1.md')

    expect(requests[0].tools?.map((tool) => tool.function?.name).sort()).toEqual([
      'find',
      'grep',
      'ls',
      'read',
      'submit_suggestions',
    ])
    const transcript = requests[1].messages?.find((message) => message.role === 'tool')
    expect(JSON.stringify(transcript?.content)).toContain('[s1:e16] TOOL bash: npm test')
    const rejection = requests[2].messages?.findLast((message) => message.role === 'tool')
    expect(JSON.stringify(rejection?.content)).toContain('s99:e1')
  }, 30_000)

  test('a failing model request falls back to the heuristic and says why', async () => {
    const { result } = await coachWith([{ status: 401, error: 'Incorrect API key provided' }])
    expect(result.engine).toBe('heuristic')
    expect(result.fallbackReason).toContain('Incorrect API key provided')
    expect(result.suggestions.length).toBeGreaterThan(0)
  }, 60_000)

  test('an agent that never submits falls back to the heuristic', async () => {
    const { result, requests } = await coachWith([{ text: 'Here are my thoughts.' }])
    expect(requests.length).toBe(2)
    expect(result.engine).toBe('heuristic')
    expect(result.fallbackReason).toContain('without submitting')
  }, 30_000)
})

describe('engine selection', () => {
  test('PI_COACH_OFFLINE forces the heuristic', async () => {
    const engine = await resolveEngine({ PI_COACH_OFFLINE: '1' })
    expect(engine).toEqual({ status: { mode: 'heuristic', reason: 'PI_COACH_OFFLINE is set.' } })
  })
})
