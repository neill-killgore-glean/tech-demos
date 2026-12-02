/**
 * Offline coach. Deterministic pattern detectors over the timeline, used when
 * no model is configured. It only finds what it was written to look for:
 * a known set of correction themes, wrong package runner, edits to unread
 * files, near-duplicate prompts, and repeated command sequences.
 */
import type { Evidence, PromptEvent, ToolEvent } from '../../shared/types.ts'
import { commandProgram, sameCommand } from '../sessions/flags.ts'
import { type CoachSession, type Draft, toEvidence } from './evidence.ts'

const MIN_OCCURRENCES = 2
const MIN_SESSIONS = 2
/** A correction means a person had to step in, so it counts double. */
const CORRECTION_WEIGHT = 2

interface Located<T> {
  session: CoachSession
  event: T
}

function sessionsOf(items: Located<unknown>[]): number {
  return new Set(items.map((item) => item.session.key)).size
}

function recurring(items: Located<unknown>[]): boolean {
  return items.length >= MIN_OCCURRENCES && sessionsOf(items) >= MIN_SESSIONS
}

function evidenceOf(items: Located<PromptEvent | ToolEvent>[], max: number): Evidence[] {
  // Take one per session first so the excerpts show the spread.
  const firstPerSession = items.filter(
    (item, index) => items.findIndex((other) => other.session.key === item.session.key) === index,
  )
  const rest = items.filter((item) => !firstPerSession.includes(item))
  return [...firstPerSession, ...rest].slice(0, max).map((item) => toEvidence(item.session, item.event))
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

function tools(session: CoachSession): ToolEvent[] {
  return session.detail.events.filter((event): event is ToolEvent => event.kind === 'tool')
}

function corrections(session: CoachSession): PromptEvent[] {
  return session.detail.events.filter(
    (event): event is PromptEvent => event.kind === 'prompt' && event.correction !== undefined,
  )
}

// ---- Wrong package runner ---------------------------------------------------

const RUNNER_FAMILY: Record<string, string> = {
  npm: 'npm',
  npx: 'npm',
  yarn: 'yarn',
  pnpm: 'pnpm',
  pnpx: 'pnpm',
  bun: 'bun',
  bunx: 'bun',
}

function runnerFamily(command: string): string | undefined {
  return RUNNER_FAMILY[commandProgram(command)]
}

function wrongRunner(sessions: CoachSession[], used: Set<string>): Draft[] {
  interface Swap {
    failed: Located<ToolEvent>
    worked: Located<ToolEvent>
  }
  const swaps = new Map<string, Swap[]>()
  for (const session of sessions) {
    const bash = tools(session).filter((tool) => tool.toolName === 'bash')
    bash.forEach((tool, index) => {
      const from = runnerFamily(tool.target)
      if (!from || !tool.result?.isError) return
      const worked = bash
        .slice(index + 1, index + 7)
        .find((later) => later.result && !later.result.isError && runnerFamily(later.target) && runnerFamily(later.target) !== from)
      if (!worked) return
      const key = `${from}>${runnerFamily(worked.target)}`
      swaps.set(key, [...(swaps.get(key) ?? []), { failed: { session, event: tool }, worked: { session, event: worked } }])
    })
  }

  const drafts: Draft[] = []
  for (const [key, list] of swaps) {
    const failures = list.map((swap) => swap.failed)
    if (!recurring(failures)) continue
    const [from, to] = key.split('>')
    const mentionsBoth = new RegExp(`\\b${from}\\b[\\s\\S]*\\b${to}\\b|\\b${to}\\b[\\s\\S]*\\b${from}\\b`, 'i')
    const told = sessions.flatMap((session) =>
      corrections(session)
        .filter((prompt) => mentionsBoth.test(prompt.text))
        .map((event) => ({ session, event })),
    )
    told.forEach((item) => used.add(item.event.id))

    const examples = list
      .filter((swap) => sameCommand(swap.failed.event.target, swap.worked.event.target))
      .sort((a, b) => a.failed.event.target.length - b.failed.event.target.length)
      .filter((swap, index, all) => all.findIndex((other) => other.failed.event.target === swap.failed.event.target) === index)
      .slice(0, 2)
    const programs = [...new Set(failures.map((item) => commandProgram(item.event.target)))]
    const lines = [
      `- This project uses \`${to}\`. Do not run ${programs.map((program) => `\`${program}\``).join(' or ')}.`,
      ...examples.map((swap) => `- Run \`${swap.worked.event.target}\`, not \`${swap.failed.event.target}\`.`),
    ]
    const toldText = told.length > 0 ? ` You pointed this out by hand ${plural(told.length, 'time')}.` : ''
    drafts.push({
      id: `agents-md:runner-${from}-${to}`,
      kind: 'agents-md',
      title: `Use ${to}, not ${from}`,
      rationale: `${plural(failures.length, 'command')} run with ${programs.join(' or ')} failed across ${plural(sessionsOf(failures), 'session')} before \`${to}\` was used instead.${toldText}`,
      targetPath: 'AGENTS.md',
      content: `## Commands\n${lines.join('\n')}`,
      evidence: [...evidenceOf(told, 2), ...evidenceOf(failures, 4), toEvidence(list[0].worked.session, list[0].worked.event)],
      weight: (failures.length + CORRECTION_WEIGHT * told.length) * sessionsOf(failures),
    })
  }
  return drafts
}

// ---- Correction themes ------------------------------------------------------

interface Theme {
  id: string
  /** Matches the user's correction. */
  said: RegExp
  /** Matches the tool call that provoked it, if there is a typical one. */
  action?: RegExp
  title: string
  heading: string
  lines: string[]
  cause: string
}

const THEMES: Theme[] = [
  {
    id: 'commit',
    said: /\b(commit|push)(s|ed|ing)?\b/i,
    action: /\bgit\b[^\n]*\b(commit|push)\b/,
    title: 'Never commit or push unless asked',
    heading: '## Git',
    lines: [
      '- Never run `git commit` or `git push` unless the user asks for it in that message.',
      '- After finishing a change, stop and show the diff.',
    ],
    cause: 'the agent committed or pushed without being asked',
  },
  {
    id: 'plan-first',
    said: /\b(explain|plan|propose|discuss|ask)\w*\b[^.?!]*\b(before|first)\b|\bbefore you (touch|change|edit|implement|write)\b/i,
    title: 'Propose before wide changes',
    heading: '## Scope',
    lines: [
      '- Before changing more than one file, say what you plan to do and wait for a yes.',
      '- Prefer the smallest change that fixes the problem.',
    ],
    cause: 'the agent started a larger change than was wanted',
  },
  {
    id: 'read-first',
    said: /\bread\b[^.?!]*\b(first|before|whole|full|entire)\b/i,
    title: 'Read before editing',
    heading: '## Editing',
    lines: ['- Read a file in full before changing it.'],
    cause: 'the agent changed files it had not read',
  },
  {
    id: 'run-tests',
    said: /\b(run|ran|rerun|re-run)\b[^.?!]*\btests?\b|\btests? (fail|are failing|still fail)/i,
    title: 'Run the tests before reporting done',
    heading: '## Testing',
    lines: ['- Run the test suite after every change and report the result before saying the work is done.'],
    cause: 'the agent reported work as done without running the tests',
  },
  {
    id: 'scope',
    said: /\b(didn'?t|did not|never) ask\b|\bnot what i (asked|wanted)\b|\b(only|just) (do|change|touch|fix)\b/i,
    title: 'Stay inside the request',
    heading: '## Scope',
    lines: ['- Do only what was asked. Mention other problems you notice instead of fixing them.'],
    cause: 'the agent did more than was asked',
  },
]

function correctionThemes(sessions: CoachSession[], used: Set<string>, notes: string[]): Draft[] {
  const byTheme = new Map<Theme, { said: Located<PromptEvent>[]; actions: Located<ToolEvent>[] }>()
  let unmatched = 0
  for (const session of sessions) {
    for (const prompt of corrections(session)) {
      if (used.has(prompt.id)) continue
      const theme = THEMES.find((candidate) => candidate.said.test(prompt.text))
      if (!theme) {
        unmatched++
        continue
      }
      const group = byTheme.get(theme) ?? { said: [], actions: [] }
      group.said.push({ session, event: prompt })
      const action = theme.action
      if (action) {
        const before = session.detail.events.slice(Math.max(0, prompt.ordinal - 9), prompt.ordinal - 1).reverse()
        const cause = before.find((event): event is ToolEvent => event.kind === 'tool' && action.test(event.target))
        if (cause) group.actions.push({ session, event: cause })
      }
      byTheme.set(theme, group)
    }
  }

  const drafts: Draft[] = []
  const once: string[] = []
  for (const [theme, group] of byTheme) {
    if (!recurring(group.said)) {
      once.push(theme.title)
      continue
    }
    drafts.push({
      id: `agents-md:${theme.id}`,
      kind: 'agents-md',
      title: theme.title,
      rationale: `You corrected this ${plural(group.said.length, 'time')} across ${plural(sessionsOf(group.said), 'session')}: ${theme.cause}.`,
      targetPath: 'AGENTS.md',
      content: `${theme.heading}\n${theme.lines.join('\n')}`,
      evidence: [...evidenceOf(group.said, 4), ...evidenceOf(group.actions, 2)],
      weight: CORRECTION_WEIGHT * group.said.length * sessionsOf(group.said),
    })
  }
  if (once.length > 0) {
    notes.push(`Seen in only one session, so left out: ${once.map((title) => `"${title}"`).join(', ')}.`)
  }
  if (unmatched > 0) {
    notes.push(
      `${plural(unmatched, 'correction')} did not match any theme the offline heuristic knows. The Pi agent engine reads every correction.`,
    )
  }
  return drafts
}

// ---- Edits to files that were never read -------------------------------------

function editWithoutRead(sessions: CoachSession[]): Draft[] {
  const misses: Located<ToolEvent>[] = []
  for (const session of sessions) {
    const known = new Set<string>()
    for (const tool of tools(session)) {
      const ok = tool.result && !tool.result.isError
      if ((tool.toolName === 'read' || tool.toolName === 'write') && ok) known.add(tool.target)
      const missed = tool.toolName === 'edit' && tool.result?.isError && /Could not find/.test(tool.result.text)
      if (missed && !known.has(tool.target)) misses.push({ session, event: tool })
    }
  }
  if (!recurring(misses)) return []
  return [
    {
      id: 'agents-md:edit-unread',
      kind: 'agents-md',
      title: 'Read a file before the first edit',
      rationale: `${plural(misses.length, 'edit')} across ${plural(sessionsOf(misses), 'session')} failed with "Could not find the exact text" on a file the agent had not read in that session.`,
      targetPath: 'AGENTS.md',
      content:
        '## Editing\n- Read a file in full before the first edit to it. Do not write `oldText` from memory or from a diff excerpt.',
      evidence: evidenceOf(misses, 4),
      weight: misses.length * sessionsOf(misses),
    },
  ]
}

// ---- Near-duplicate prompts ---------------------------------------------------

const STOPWORDS = new Set(
  'a an and any are as at be but by can do don for from give has have i if in is it its just let me my no not of on or our so that the then there this to too under up us was we what when with you your'.split(
    ' ',
  ),
)
// Trailing punctuation belongs to the sentence, not the link.
const URL_PATTERN = /https?:\/\/[^\s]*[^\s.,;:!?)]/g
const hasUrl = (text: string) => /https?:\/\/\S/.test(text)

function promptWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(URL_PATTERN, ' urlarg ')
    .replace(/\d+(\.\d+)*/g, ' ')
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
  return new Set(words)
}

function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / (a.size + b.size - shared || 1)
}

function repeatedPrompts(sessions: CoachSession[]): Draft[] {
  const clusters: { words: Set<string>; members: Located<PromptEvent>[] }[] = []
  for (const session of sessions) {
    for (const event of session.detail.events) {
      if (event.kind !== 'prompt' || event.correction || event.text.length < 80) continue
      const words = promptWords(event.text)
      const cluster = clusters.find((candidate) => overlap(candidate.words, words) >= 0.45)
      if (cluster) cluster.members.push({ session, event })
      else clusters.push({ words, members: [{ session, event }] })
    }
  }

  return clusters
    .filter((cluster) => recurring(cluster.members))
    .map((cluster) => {
      const longest = [...cluster.members].sort((a, b) => b.event.text.length - a.event.text.length)[0]
      const takesUrl = cluster.members.every((member) => hasUrl(member.event.text))
      const body = takesUrl ? longest.event.text.replace(URL_PATTERN, () => '$1') : longest.event.text
      const name = [...promptWords(longest.event.text)].filter((word) => word !== 'urlarg').slice(0, 2).join('-') || 'prompt'
      const description = body.replaceAll('$1', '<url>').split(/(?<=[.!?])\s/).slice(0, 2).join(' ').slice(0, 140)
      const frontmatter = [
        '---',
        `description: ${JSON.stringify(description)}`,
        ...(takesUrl ? ['argument-hint: "<url>"'] : []),
        '---',
      ]
      return {
        id: `prompt-template:${name}`,
        kind: 'prompt-template' as const,
        title: `Prompt template /${name}`,
        rationale: `You typed close variants of this prompt ${plural(cluster.members.length, 'time')} across ${plural(sessionsOf(cluster.members), 'session')}. As a template it becomes \`/${name}${takesUrl ? ' <url>' : ''}\`.`,
        targetPath: `.pi/prompts/${name}.md`,
        content: `${frontmatter.join('\n')}\n${body}\n`,
        evidence: evidenceOf(cluster.members, 4),
        weight: cluster.members.length * sessionsOf(cluster.members),
      }
    })
}

// ---- Repeated command sequences -------------------------------------------------

const SUBCOMMAND_CLIS = new Set(
  'git gh bun bunx npm npx pnpm yarn docker kubectl cargo go make pip uv terraform aws gcloud'.split(' '),
)
const LOOKUP_COMMANDS = new Set('ls cat rg grep find head tail wc echo cd pwd awk sed sort uniq tree which'.split(' '))
const MIN_SEQUENCE = 5

interface Step {
  action: string
  /** The command as typed, or the path for edits. */
  detail: string
  located: Located<ToolEvent>
}

function steps(session: CoachSession): Step[] {
  const out: Step[] = []
  const push = (step: Step) => {
    if (out.at(-1)?.action !== step.action) out.push(step)
  }
  for (const tool of tools(session)) {
    if (!tool.result || tool.result.isError) continue
    const located = { session, event: tool }
    if (tool.toolName === 'edit' || tool.toolName === 'write') {
      push({ action: `edit ${tool.target}`, detail: tool.target, located })
    } else if (tool.toolName === 'bash') {
      for (const segment of tool.target.split(/&&|;/).map((part) => part.trim())) {
        const words = segment.split(/\s+/)
        const program = words[0]
        if (!program || LOOKUP_COMMANDS.has(program) || !/^[a-z][\w-]*$/.test(program)) continue
        const sub: string[] = []
        if (SUBCOMMAND_CLIS.has(program)) {
          for (const word of words.slice(1, 3)) {
            if (!/^[a-z][a-z-]*$/.test(word)) break
            sub.push(word)
          }
        }
        push({ action: [program, ...sub].join(' '), detail: segment, located })
      }
    }
  }
  return out
}

/** Longest common subsequence of two action lists. */
function commonSequence(a: string[], b: string[]): string[] {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(a[i])
      i++
      j++
    } else if (table[i + 1][j] >= table[i][j + 1]) i++
    else j++
  }
  return out
}

function repeatedSequences(sessions: CoachSession[]): Draft[] {
  const bySession = sessions.map((session) => ({ session, steps: steps(session) }))
  let best: string[] = []
  for (let i = 0; i < bySession.length; i++) {
    for (let j = i + 1; j < bySession.length; j++) {
      const shared = commonSequence(
        bySession[i].steps.map((step) => step.action),
        bySession[j].steps.map((step) => step.action),
      )
      if (shared.length > best.length) best = shared
    }
  }
  if (best.length < MIN_SEQUENCE) return []

  const supporters = bySession.filter(
    (candidate) => commonSequence(candidate.steps.map((step) => step.action), best).length >= best.length * 0.8,
  )
  const latest = supporters.at(-1)!
  const firstPrompts = supporters.map((supporter) =>
    supporter.session.detail.events.find((event): event is PromptEvent => event.kind === 'prompt'),
  )
  const sharedWord = [...promptWords(firstPrompts[0]?.text ?? '')].find((word) =>
    firstPrompts.every((prompt) => prompt && promptWords(prompt.text).has(word)),
  )
  const name = sharedWord ?? best.at(-1)!.replace(/[^a-z]+/g, '-')

  let cursor = 0
  const lines = best.map((action, index) => {
    const at = latest.steps.findIndex((step, position) => position >= cursor && step.action === action)
    const step = at >= 0 ? latest.steps[at] : undefined
    if (at >= 0) cursor = at + 1
    if (action.startsWith('edit ')) return `${index + 1}. Edit \`${action.slice(5)}\``
    return `${index + 1}. \`${step?.detail ?? action}\``
  })
  const content = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(`Runs the ${name} routine for this project: ${best.join(', ')}. Use when asked to ${name}.`)}`,
    '---',
    '',
    `# ${name}`,
    '',
    `Stub drafted from ${plural(supporters.length, 'session')} where these steps ran in this order. Review each step before relying on it; values such as version numbers come from the latest run ("${latest.session.detail.name}").`,
    '',
    ...lines,
    '',
  ].join('\n')

  const promptEvidence = supporters.flatMap((supporter, index) =>
    firstPrompts[index] ? [toEvidence(supporter.session, firstPrompts[index])] : [],
  )
  const stepEvidence = supporters.flatMap((supporter) => {
    const step = supporter.steps.find((candidate) => candidate.action === best.at(-1))
    return step ? [toEvidence(step.located.session, step.located.event)] : []
  })
  return [
    {
      id: `skill:${name}`,
      kind: 'skill',
      title: `Skill stub: ${name}`,
      rationale: `The same ${best.length} steps ran in the same order in ${plural(supporters.length, 'session')}, with you prompting each stage by hand.`,
      targetPath: `.pi/skills/${name}/SKILL.md`,
      content,
      evidence: [...promptEvidence, ...stepEvidence].slice(0, 6),
      weight: supporters.length * supporters.length,
    },
  ]
}

export function heuristicCoach(sessions: CoachSession[]): { drafts: Draft[]; notes: string[] } {
  const notes: string[] = []
  const used = new Set<string>()
  const drafts = [
    ...wrongRunner(sessions, used),
    ...correctionThemes(sessions, used, notes),
    ...editWithoutRead(sessions),
    ...repeatedPrompts(sessions),
    ...repeatedSequences(sessions),
  ]
  return { drafts, notes }
}
