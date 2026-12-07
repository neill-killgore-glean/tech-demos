import type { LaneId } from '../../shared/types.ts'

interface Brief {
  role: string
  grounding: string
  focus: string
  leaveOut: string
}

const BRIEFS: Record<LaneId, Brief> = {
  security: {
    role: 'the security reviewer',
    grounding:
      "our company's security standards: the secure coding standard, the secrets policy, and the logging and data handling guidelines",
    focus:
      'injection, authentication and authorization, secrets, cryptography and randomness, sensitive data in logs or responses, and unsafe input handling',
    leaveOut: 'Leave test coverage and test quality out; the test analyzer covers them.',
  },
  tests: {
    role: 'the test analyzer',
    grounding: "our company's testing conventions and engineering guidelines for tests",
    focus:
      'branches and failure paths that no test covers, assertions that would pass on broken code, code that cannot be tested as written, and mocks that leak or hide behavior',
    leaveOut: 'Leave security weaknesses out unless they make the code untestable; the security reviewer covers them.',
  },
}

function numbered(code: string): string {
  const lines = code.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
  const width = String(lines.length).length
  return lines.map((line, index) => `${String(index + 1).padStart(width)}| ${line}`).join('\n')
}

/**
 * The message a lane sends to Glean. Neither the agents API nor the chat API
 * takes a separate system prompt, so the instructions and the output format
 * travel with the snippet. The format is what the lead step parses.
 */
export function buildLanePrompt(lane: LaneId, code: string): string {
  const brief = BRIEFS[lane]
  return `You are ${brief.role} in a two-person code review squad. Review the TypeScript snippet below against ${brief.grounding}. Search company knowledge for the documents that apply and cite them.

Look for ${brief.focus}. ${brief.leaveOut}

Report at most 5 findings, most severe first. Write each finding in exactly this format and write nothing else:

### [SEVERITY] Short title
**Where:** line N (or lines N-M), using the line numbers shown
**Why:** one or two sentences that name the rule the code breaks
**Fix:** the concrete change, with a short code example when it helps

SEVERITY is one of CRITICAL, HIGH, MEDIUM, LOW. If nothing is wrong, reply with exactly: No findings.

Snippet, with line numbers added:

\`\`\`ts
${numbered(code)}
\`\`\``
}
