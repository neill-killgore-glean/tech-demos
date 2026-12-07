import type { PlatformAgentRunStreamEvent } from '@gleanwork/api-client/models/components'
import { SAMPLE_SNIPPET } from '../../shared/sample-snippet.ts'
import type { LaneId } from '../../shared/types.ts'

/**
 * The replay recording: a review of the bundled sample, scripted by hand in the
 * shape of the SDK's agent run events. It was not captured from a Glean tenant.
 * The documents it cites are the sample pages in `public/sample-docs`.
 */

export interface RecordedEvent {
  /** How long after the previous event this one arrives. */
  delayMs: number
  event: PlatformAgentRunStreamEvent
}

interface SampleDoc {
  title: string
  path: string
  datasource: string
}

const SAMPLE_DOCS = {
  'secure-coding#database-access': {
    title: 'Secure Coding Standard, 3.2 Database Access',
    path: '/sample-docs/secure-coding-standard.html#database-access',
    datasource: 'confluence',
  },
  'secure-coding#tokens': {
    title: 'Secure Coding Standard, 5.1 Tokens and Randomness',
    path: '/sample-docs/secure-coding-standard.html#tokens',
    datasource: 'confluence',
  },
  'secure-coding#auth-flows': {
    title: 'Secure Coding Standard, 6.3 Authentication Flows',
    path: '/sample-docs/secure-coding-standard.html#auth-flows',
    datasource: 'confluence',
  },
  'secrets#storage': {
    title: 'Secrets Management Policy, 2 Storage and Rotation',
    path: '/sample-docs/secrets-management-policy.html#storage',
    datasource: 'confluence',
  },
  'logging#credentials': {
    title: 'Logging and Personal Data Guideline, 4 Credentials and Identifiers',
    path: '/sample-docs/logging-and-personal-data.html#credentials',
    datasource: 'gdrive',
  },
  'testing#branches': {
    title: 'Testing Conventions, 2.1 Branches and Failure Paths',
    path: '/sample-docs/testing-conventions.html#branches',
    datasource: 'confluence',
  },
  'testing#behavior': {
    title: 'Testing Conventions, 3.2 Assert on Behavior',
    path: '/sample-docs/testing-conventions.html#behavior',
    datasource: 'confluence',
  },
  'testing#determinism': {
    title: 'Testing Conventions, 4.1 Clocks, Randomness and Keys',
    path: '/sample-docs/testing-conventions.html#determinism',
    datasource: 'confluence',
  },
  'testing#mocks': {
    title: 'Testing Conventions, 5.3 Module Mocks',
    path: '/sample-docs/testing-conventions.html#mocks',
    datasource: 'confluence',
  },
} satisfies Record<string, SampleDoc>

type SampleDocId = keyof typeof SAMPLE_DOCS

function lineOf(fragment: string): number {
  const index = SAMPLE_SNIPPET.split('\n').findIndex((line) => line.includes(fragment))
  if (index === -1) throw new Error(`The sample snippet no longer contains: ${fragment}`)
  return index + 1
}

const L = {
  secret: lineOf('const RESET_SECRET'),
  query: lineOf('SELECT id, email'),
  unknownEmail: lineOf('if (!user)'),
  nonce: lineOf('Math.random()'),
  sign: lineOf('jwt.sign'),
  log: lineOf('logger.info'),
  mockFirst: lineOf("mock.module('./db'"),
  mockLast: lineOf("mock.module('./mailer'"),
  testFirst: lineOf("test('sends a reset mail'"),
  assertion: lineOf('expect(result.ok)'),
}

const cite = (id: SampleDocId) => `[[cite:${id}]]`

const SECURITY_SCRIPT = `### [CRITICAL] SQL built by string interpolation
**Where:** line ${L.query}
**Why:** \`email\` goes straight into the query text, so a crafted address can read or change any row. Every value that comes from a request must be a bound parameter.${cite('secure-coding#database-access')}
**Fix:** Pass the value as a parameter and let the driver quote it.

\`\`\`ts
const rows = await db.query('SELECT id, email FROM users WHERE email = $1', [email])
\`\`\`

### [HIGH] Signing secret committed to source
**Where:** line ${L.secret}
**Why:** Anyone who can read the repository can mint valid reset tokens. Secrets come from the secret manager and are rotated on a schedule.${cite('secrets#storage')}
**Fix:** Load the key at startup with \`getSecret('password-reset/signing-key')\`, fail fast when it is missing, and rotate the committed value.

### [HIGH] Reset token is guessable and never expires
**Where:** lines ${L.nonce}-${L.sign}
**Why:** \`Math.random()\` is not a cryptographic source, and the token has no \`exp\` claim, so a leaked link works forever. Tokens that grant access need a CSPRNG and a lifetime of 15 minutes or less.${cite('secure-coding#tokens')}
**Fix:** Use \`randomBytes(32).toString('base64url')\` for the nonce and sign with \`{ expiresIn: '15m' }\`.

### [MEDIUM] Reset link written to the log
**Where:** line ${L.log}
**Why:** The log line holds an email address and a live credential, and logs are readable by far more people than the user table.${cite('logging#credentials')}
**Fix:** Log the event and the user id only: \`logger.info('password reset requested', { userId: user.id })\`.

### [MEDIUM] Response reveals which emails have accounts
**Where:** line ${L.unknownEmail}
**Why:** A different answer for unknown addresses lets an attacker enumerate accounts. Authentication flows answer the same way whether or not the account exists.${cite('secure-coding#auth-flows')}
**Fix:** Return \`{ ok: true }\` in both cases and send mail only when the user exists.
`

const TESTS_SCRIPT = `### [HIGH] Only the happy path is tested
**Where:** lines ${L.testFirst}-${L.assertion + 1}
**Why:** The handler returns early for an unknown email and can throw from the query or the mailer, and no test reaches any of that. Every branch that returns or throws needs its own test.${cite('testing#branches')}
**Fix:** Add cases for an unknown email, a failing query, and a failing mailer.

### [HIGH] The test asserts nothing about the mail
**Where:** line ${L.assertion}
**Why:** \`result.ok\` is true even if the handler mails the wrong address or an empty link. Tests assert on what the user or the next system observes.${cite('testing#behavior')}
**Fix:** Keep a handle on the mailer mock and check its call.

\`\`\`ts
expect(sendMail).toHaveBeenCalledWith(
  'ada@example.com',
  'Reset your password',
  expect.stringContaining('/reset?token='),
)
\`\`\`

### [MEDIUM] Token creation cannot be controlled from a test
**Where:** lines ${L.nonce}-${L.sign}
**Why:** The nonce comes from a global random source and the key from a module constant, so a test cannot predict the token or check its claims. Clocks, randomness and keys are passed in.${cite('testing#determinism')}
**Fix:** Accept \`{ randomNonce, signingKey, now }\` as a second argument with production defaults, and assert on the decoded token.

### [LOW] Module mocks leak into other test files
**Where:** lines ${L.mockFirst}-${L.mockLast}
**Why:** \`mock.module\` replaces \`./db\` and \`./mailer\` for the whole test process, so later files silently get the fakes.${cite('testing#mocks')}
**Fix:** Pass \`db\` and \`sendMail\` to the handler as arguments, so the test needs no module mocks.
`

/** Words per event and gaps between events cycle through these, so the replay has an uneven rhythm without randomness. */
const WORDS_PER_EVENT = [3, 2, 4, 3, 2, 3, 4]
const GAPS_MS = [70, 110, 60, 95, 140, 80, 65, 120]

function wordGroups(text: string): string[] {
  // Leading whitespace stays with the first word, so the groups join back to the exact text.
  const words = text.match(/\s*\S+\s*|\s+/g) ?? []
  const groups: string[] = []
  let size = 0
  for (let index = 0; index < words.length; index += size) {
    size = WORDS_PER_EVENT[groups.length % WORDS_PER_EVENT.length]
    groups.push(words.slice(index, index + size).join(''))
  }
  return groups
}

function record(script: string, firstDelayMs: number, pace: number): RecordedEvent[] {
  const events: RecordedEvent[] = []
  // Splitting on the marker leaves text at even indexes and document ids at odd ones.
  const parts = script.split(/\[\[cite:([^\]]+)\]\]/)

  for (let index = 0; index < parts.length; index += 2) {
    const groups = wordGroups(parts[index])
    const cited = parts[index + 1] as SampleDocId | undefined

    groups.forEach((text, position) => {
      const doc = cited && position === groups.length - 1 ? SAMPLE_DOCS[cited] : undefined
      events.push({
        delayMs:
          events.length === 0 ? firstDelayMs : Math.round(GAPS_MS[events.length % GAPS_MS.length] * pace),
        event: {
          id: String(events.length + 1),
          event: 'message',
          data: {
            messages: [
              {
                role: 'GLEAN_AI',
                content: [
                  {
                    type: 'text',
                    text,
                    annotations: doc && [
                      {
                        type: 'CITATION',
                        sources: [
                          { type: 'DOCUMENT', url: doc.path, title: doc.title, datasource: doc.datasource },
                        ],
                        end_index: text.length,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      })
    })
  }
  return events
}

export const RECORDINGS: Record<LaneId, RecordedEvent[]> = {
  security: record(SECURITY_SCRIPT, 900, 1),
  tests: record(TESTS_SCRIPT, 1500, 1.1),
}
