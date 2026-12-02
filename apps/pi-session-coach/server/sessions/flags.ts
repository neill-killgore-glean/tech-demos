/**
 * Heuristics behind the timeline's "correction" and "retry" flags. They are
 * pattern matches, not understanding; the UI labels them as heuristic.
 */

const CORRECTION_PATTERNS: RegExp[] = [
  /^(no|nope|wrong|stop|wait|hold on|again|ugh|wtf|dude)\b/i,
  /\bi (said|told you|asked( you)? (for|to)|didn'?t ask|did not ask|never (said|asked))\b/i,
  /\b(that'?s|that is|this is|it'?s) (not what|wrong|not right|incorrect)\b/i,
  /\bnot what i (asked|wanted|meant)\b/i,
  /\bwhy (did|are|would|do) you\b/i,
  /\byou (forgot|missed|broke|ignored|skipped|keep|kept)\b/i,
  /\b(don'?t|do not|never|stop)\s+\w+(\s+\w+){0,6}\s+(unless|until|without|again|before)\b/i,
  /\b(revert|undo|put (it|that|them|the \w+( \w+)?) back|roll(ed)? back)\b/i,
  /\b(we|i) use \w+[^.]{0,40},? not \w+/i,
  // "bun. not npm", but not an instruction such as "Do not change the API".
  /^\W*(?!(do|does|did|is|are|was|were|should|could|would|can|will|must|may|might|have|has|had|please|and|but|if)\b)\w+[.,]? not \w+\b/i,
  /\bsupposed to\b/i,
  /\binstead of\b.*\bwhat i\b/i,
]

/** Returns the phrase that makes a prompt read as a correction, if any. */
export function correctionPhrase(text: string): string | undefined {
  const head = text.slice(0, 400)
  for (const pattern of CORRECTION_PATTERNS) {
    const match = pattern.exec(head)
    if (match) return match[0]
  }
  return undefined
}

const PACKAGE_RUNNERS = new Set(['npm', 'npx', 'yarn', 'pnpm', 'pnpx', 'bun', 'bunx'])
const SHELL_OPERATORS = new Set(['&&', '||', ';', '|', '--'])

/**
 * Words of a shell command with package runners folded together, so that
 * `npm test` and `bun test` count as the same thing being attempted.
 */
export function commandWords(command: string): Set<string> {
  const words = command
    .toLowerCase()
    .replace(/["'`]/g, '')
    .split(/\s+/)
    .filter((word) => word && !SHELL_OPERATORS.has(word))
    .map((word) => (PACKAGE_RUNNERS.has(word) ? '<runner>' : word))
  return new Set(words)
}

export function sameCommand(a: string, b: string): boolean {
  const wordsA = commandWords(a)
  const wordsB = commandWords(b)
  if (wordsA.size === 0 || wordsB.size === 0) return false
  let shared = 0
  for (const word of wordsA) if (wordsB.has(word)) shared++
  return shared / (wordsA.size + wordsB.size - shared) >= 0.5
}

/** First word of the first command in a shell line: `cd x && npm test` gives `npm`. */
export function commandProgram(command: string): string {
  const segments = command.split(/&&|\|\||;|\|/).map((segment) => segment.trim())
  for (const segment of segments) {
    const words = segment.split(/\s+/).filter((word) => !/^\w+=/.test(word))
    const program = words[0]
    if (program && program !== 'cd' && program !== 'sudo') return program
  }
  return ''
}
