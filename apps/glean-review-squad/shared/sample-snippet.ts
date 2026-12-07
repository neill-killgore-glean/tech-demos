/**
 * The bundled buggy sample. The replay recording refers to it by line content,
 * so edits here are caught by the recording's own lookup rather than drifting.
 */
export const SAMPLE_SNIPPET = `// reset-password.ts
import jwt from 'jsonwebtoken'
import { db } from './db'
import { logger } from './logger'
import { sendMail } from './mailer'

const RESET_SECRET = 'reset-secret-2024'

export async function requestPasswordReset(email: string) {
  const rows = await db.query(
    \`SELECT id, email FROM users WHERE email = '\${email}'\`,
  )
  const user = rows[0]
  if (!user) return { ok: false, error: 'No account for that email' }

  const nonce = Math.random().toString(36).slice(2)
  const token = jwt.sign({ sub: user.id, nonce }, RESET_SECRET)
  logger.info(\`reset link for \${email}: /reset?token=\${token}\`)

  await sendMail(email, 'Reset your password', \`/reset?token=\${token}\`)
  return { ok: true }
}

// reset-password.test.ts
import { expect, mock, test } from 'bun:test'
import { requestPasswordReset } from './reset-password'

mock.module('./db', () => ({
  db: { query: async () => [{ id: 7, email: 'ada@example.com' }] },
}))
mock.module('./mailer', () => ({ sendMail: mock(async () => {}) }))

test('sends a reset mail', async () => {
  const result = await requestPasswordReset('ada@example.com')
  expect(result.ok).toBe(true)
})
`

function normalized(code: string): string {
  return code.replace(/\r\n?/g, '\n').trim()
}

/** The replay recording reviews the sample and nothing else, so replay mode only accepts the sample. */
export function isSampleSnippet(code: string): boolean {
  return normalized(code) === normalized(SAMPLE_SNIPPET)
}
