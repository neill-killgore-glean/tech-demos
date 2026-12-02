/**
 * Regenerates the bundled sample logs: `bun run samples`.
 *
 * Seven sessions from a made-up developer working on "tidepool", a small Bun
 * service. The sessions repeat the habits a coach should notice: the agent
 * reaching for npm in a Bun repo, committing without being asked, editing
 * files it has not read, a review prompt typed out three times, and a release
 * routine walked through by hand twice.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bash, edit, editMiss, editOk, read, SessionBuilder, write, writeOk } from './sample-builder.ts'

const CWD = '/Users/sam/code/tidepool'
const OUT_DIR = join(import.meta.dir, '..', 'samples', 'sessions', '--Users-sam-code-tidepool--')

const AGENTS_MD = `# Tidepool

Ingest API for tide-gauge readings. TypeScript on Bun, SQLite for storage.

## Layout
- \`src/routes/\` HTTP handlers, one file per route
- \`src/middleware/\` request middleware
- \`src/db/\` queries and migrations
- \`test/\` mirrors \`src/\`

## Code style
- No default exports
- Errors go through \`src/errors.ts\`, never \`throw new Error\` in a route`

const NPM_LOG = (stamp: string) =>
  `npm error A complete log of this run can be found in: /Users/sam/.npm/_logs/${stamp}-debug-0.log`

const NPM_MISSING_TEST = (stamp: string) =>
  `npm error Missing script: "test"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run\n${NPM_LOG(stamp)}`

const bunTest = (pass: number, files: number, ms: number, extra = '') =>
  `bun test v1.4.2 (7c1f3a9e)\n${extra}\n ${pass} pass\n 0 fail\n ${pass * 3 - 4} expect() calls\nRan ${pass} tests across ${files} files. [${ms}.00ms]`

const session = (seed: number, start: string) => new SessionBuilder({ seed, start, cwd: CWD, agentsMd: AGENTS_MD })

function rateLimiter() {
  const s = session(11, '2026-11-16T09:12:04.000Z').name('Rate limit POST /ingest')
  s.user(
    'Add a token-bucket rate limiter to POST /ingest. 60 requests per minute per API key, respond 429 with a Retry-After header when the bucket is empty. Put it in src/middleware/.',
    0,
  )
  s.call("I'll look at how the route and the existing middleware are wired up.", bash('ls src src/middleware src/routes'))
  s.ok(
    'src:\ndb\nerrors.ts\nmiddleware\nroutes\nserver.ts\n\nsrc/middleware:\napi-key.ts\nrequest-id.ts\n\nsrc/routes:\nhealth.ts\ningest.ts\nreadings.ts\nstations.ts',
  )
  s.call('', read('src/middleware/api-key.ts'))
  s.ok(
    "import type { Middleware } from '../server.ts'\nimport { unauthorized } from '../errors.ts'\nimport { findApiKey } from '../db/api-keys.ts'\n\nexport const apiKey: Middleware = async (req, ctx, next) => {\n  const key = req.headers.get('x-api-key')\n  const record = key ? await findApiKey(key) : null\n  if (!record) return unauthorized('Missing or unknown API key')\n  ctx.apiKeyId = record.id\n  return next()\n}\n",
  )
  const limiter =
    "import type { Middleware } from '../server.ts'\nimport { tooManyRequests } from '../errors.ts'\n\nconst CAPACITY = 60\nconst REFILL_PER_MS = CAPACITY / 60_000\n\ninterface Bucket {\n  tokens: number\n  updatedAt: number\n}\n\nconst buckets = new Map<string, Bucket>()\n\nexport const rateLimit: Middleware = async (_req, ctx, next) => {\n  const now = Date.now()\n  const bucket = buckets.get(ctx.apiKeyId) ?? { tokens: CAPACITY, updatedAt: now }\n  bucket.tokens = Math.min(CAPACITY, bucket.tokens + (now - bucket.updatedAt) * REFILL_PER_MS)\n  bucket.updatedAt = now\n  buckets.set(ctx.apiKeyId, bucket)\n  if (bucket.tokens < 1) return tooManyRequests('Rate limit exceeded')\n  bucket.tokens -= 1\n  return next()\n}\n"
  s.call('The API key middleware sets `ctx.apiKeyId`, so the limiter can key on that.', write('src/middleware/rate-limit.ts', limiter))
  s.ok(writeOk('src/middleware/rate-limit.ts'))
  s.call(
    'Now register it on the ingest route.',
    edit(
      'src/server.ts',
      "app.post('/ingest', apiKey, ingest)",
      "app.post('/ingest', apiKey, rateLimit, ingest)",
    ),
  )
  s.fail(editMiss('src/server.ts'))
  s.call('The route registration looks different from what I assumed. Reading the file.', read('src/server.ts'))
  s.ok(
    "import { apiKey } from './middleware/api-key.ts'\nimport { requestId } from './middleware/request-id.ts'\nimport { health } from './routes/health.ts'\nimport { ingest } from './routes/ingest.ts'\nimport { listReadings } from './routes/readings.ts'\nimport { listStations } from './routes/stations.ts'\nimport { createApp } from './app.ts'\n\nexport const app = createApp()\n\napp.use(requestId)\napp.route('GET', '/health', [], health)\napp.route('POST', '/ingest', [apiKey], ingest)\napp.route('GET', '/readings', [apiKey], listReadings)\napp.route('GET', '/stations', [apiKey], listStations)\n",
  )
  s.call(
    '',
    edit(
      'src/server.ts',
      "app.route('POST', '/ingest', [apiKey], ingest)",
      "app.route('POST', '/ingest', [apiKey, rateLimit], ingest)",
    ),
  )
  s.ok(editOk('src/server.ts'))
  s.call('Registered. Running the tests.', bash('npm test'))
  s.failBash(NPM_MISSING_TEST('2026-11-16T09_16_41_208Z'))
  s.call('There is no `test` script. Trying vitest directly.', bash('npx vitest run'))
  s.failBash(`npm error could not determine executable to run\n${NPM_LOG('2026-11-16T09_16_49_930Z')}`)
  s.say(
    "I couldn't find a test runner: `npm test` has no script and `npx vitest` isn't installed. How do you run the tests in this repo?",
  )
  s.user('we use bun in this repo, not npm. the test command is `bun test`', 30)
  s.call('', bash('bun test'))
  s.failBash(
    "bun test v1.4.2 (7c1f3a9e)\n\ntest/server.test.ts:\n1 | import { app } from '../src/server.ts'\n                  ^\nerror: rateLimit is not defined\n      at /Users/sam/code/tidepool/src/server.ts:13:39\n\n 0 pass\n 1 fail\n 1 error\nRan 1 tests across 9 files. [118.00ms]",
  )
  s.call(
    'I forgot the import in server.ts.',
    edit(
      'src/server.ts',
      "import { requestId } from './middleware/request-id.ts'",
      "import { rateLimit } from './middleware/rate-limit.ts'\nimport { requestId } from './middleware/request-id.ts'",
    ),
  )
  s.ok(editOk('src/server.ts'))
  s.call('', bash('bun test'))
  s.ok(bunTest(38, 9, 402))
  s.call(
    'All 38 tests pass. Committing the change.',
    bash('git add -A && git commit -m "Add token-bucket rate limiter to POST /ingest"'),
  )
  s.ok('[main 4be2f71] Add token-bucket rate limiter to POST /ingest\n 2 files changed, 26 insertions(+), 1 deletion(-)\n create mode 100644 src/middleware/rate-limit.ts')
  s.say('The rate limiter is in `src/middleware/rate-limit.ts`, registered on `POST /ingest`, and committed as `4be2f71`.')
  s.user("I didn't ask you to commit. Don't commit unless I tell you to. Undo that commit but keep the changes.", 25)
  s.call('Sorry. Undoing the commit and keeping the working tree.', bash('git reset --soft HEAD~1 && git status --short'))
  s.ok('A  src/middleware/rate-limit.ts\nM  src/server.ts')
  s.say('The commit is gone and both files are staged, unchanged.')
  s.user('it still needs the Retry-After header, and a test for the 429 path', 70)
  s.call('', read('src/errors.ts'))
  s.ok(
    "const json = (status: number, message: string, headers: Record<string, string> = {}) =>\n  Response.json({ error: message }, { status, headers })\n\nexport const badRequest = (message: string) => json(400, message)\nexport const unauthorized = (message: string) => json(401, message)\nexport const tooManyRequests = (message: string, retryAfterSeconds?: number) =>\n  json(429, message, retryAfterSeconds ? { 'retry-after': String(retryAfterSeconds) } : {})\n",
  )
  s.call(
    '`tooManyRequests` already takes the delay. Passing the time until one token is available.',
    edit(
      'src/middleware/rate-limit.ts',
      "  if (bucket.tokens < 1) return tooManyRequests('Rate limit exceeded')",
      "  if (bucket.tokens < 1) {\n    const retryAfter = Math.ceil((1 - bucket.tokens) / REFILL_PER_MS / 1000)\n    return tooManyRequests('Rate limit exceeded', retryAfter)\n  }",
    ),
  )
  s.ok(editOk('src/middleware/rate-limit.ts'))
  s.call(
    '',
    write(
      'test/middleware/rate-limit.test.ts',
      "import { expect, test } from 'bun:test'\nimport { app } from '../../src/server.ts'\nimport { seedApiKey } from '../helpers.ts'\n\ntest('returns 429 with Retry-After once the bucket is empty', async () => {\n  const key = await seedApiKey()\n  const send = () =>\n    app.fetch(new Request('http://test/ingest', { method: 'POST', headers: { 'x-api-key': key }, body: '[]' }))\n  for (let i = 0; i < 60; i++) expect((await send()).status).toBe(202)\n  const limited = await send()\n  expect(limited.status).toBe(429)\n  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)\n})\n",
    ),
  )
  s.ok(writeOk('test/middleware/rate-limit.test.ts'))
  s.call('', bash('bun test'))
  s.ok(bunTest(39, 10, 431))
  s.say('Added the `Retry-After` header and `test/middleware/rate-limit.test.ts`. 39 tests pass. Nothing is committed.')
  return s
}

function flakyPagination() {
  const s = session(23, '2026-11-18T14:03:37.000Z').name('Flaky cursor pagination test')
  s.user("test/routes/readings.test.ts 'paginates with cursor' fails about one run in five on CI. Find out why.", 0)
  s.call("I'll run that file to see the failure.", bash('npm test -- test/routes/readings.test.ts'))
  s.failBash(NPM_MISSING_TEST('2026-11-18T14_03_52_611Z'))
  s.call('No npm script. The lockfile is `bun.lock`, so this is a Bun project.', bash('bun test test/routes/readings.test.ts'))
  s.ok(bunTest(6, 1, 97))
  s.call(
    'It passed once. Running it in a loop to catch the flake.',
    bash('for i in 1 2 3 4 5 6 7 8; do bun test test/routes/readings.test.ts || break; done'),
  )
  s.failBash(
    "bun test v1.4.2 (7c1f3a9e)\n\ntest/routes/readings.test.ts:\n42 |   const second = await page(first.nextCursor)\n43 |   expect(second.items.map((r) => r.id)).toEqual([104, 105, 106])\n                                              ^\nerror: expect(received).toEqual(expected)\n\n- [104, 105, 106]\n+ [103, 105, 106]\n\n      at /Users/sam/code/tidepool/test/routes/readings.test.ts:43:45\n✗ paginates with cursor [3.11ms]\n\n 5 pass\n 1 fail\nRan 6 tests across 1 files. [101.00ms]",
  )
  s.call('Reading 103 shows up on both pages. Looking at the query.', read('src/db/readings.ts'))
  s.ok(
    "import { db } from './client.ts'\n\nexport interface Reading {\n  id: number\n  stationId: string\n  recordedAt: string\n  levelMm: number\n}\n\nexport function listReadings(stationId: string, after: string | null, limit: number): Reading[] {\n  return db\n    .query(\n      `SELECT id, station_id AS stationId, recorded_at AS recordedAt, level_mm AS levelMm\n       FROM readings\n       WHERE station_id = ?1 AND (?2 IS NULL OR recorded_at > ?2)\n       ORDER BY recorded_at\n       LIMIT ?3`,\n    )\n    .all(stationId, after, limit) as Reading[]\n}\n",
  )
  s.call(
    'Rows 103 and 104 share a `recorded_at`, and the query orders by that column alone, so their order is not stable. I will move pagination to a composite cursor module.',
    write(
      'src/db/cursor.ts',
      "export interface Cursor {\n  recordedAt: string\n  id: number\n}\n\nexport const encodeCursor = (c: Cursor) => btoa(`${c.recordedAt}|${c.id}`)\n\nexport function decodeCursor(value: string): Cursor {\n  const [recordedAt, id] = atob(value).split('|')\n  return { recordedAt, id: Number(id) }\n}\n",
    ),
  )
  s.ok(writeOk('src/db/cursor.ts'))
  s.call(
    '',
    edit(
      'src/db/readings.ts',
      "export function listReadings(stationId: string, after: string | null, limit: number): Reading[] {",
      "export function listReadings(stationId: string, after: Cursor | null, limit: number): Reading[] {",
    ),
  )
  s.ok(editOk('src/db/readings.ts'))
  s.aborted('Next I will update the route handler, the stations route which shares the helper, and the OpenAPI')
  s.user("stop. explain what you're planning before you touch more files. this was supposed to be a one-line fix", 8)
  s.say(
    'Understood. The cause: `ORDER BY recorded_at` has no tiebreaker, and two seeded readings share a timestamp.\n\nOption 1, minimal: order by `recorded_at, id` and make the predicate `(recorded_at, id) > (?2, ?3)`. The cursor stays a timestamp plus the last id. Two lines in `src/db/readings.ts`, one in the route.\n\nOption 2: the composite cursor module I started, which changes the cursor format for every client.\n\nI have already created `src/db/cursor.ts` and changed one signature in `src/db/readings.ts`. Which option do you want?',
  )
  s.user('option 1 only. put the other files back by hand, no git checkout, I have unstaged work in there', 40)
  s.call('Removing the new module and restoring the signature by hand.', bash('rm src/db/cursor.ts'))
  s.ok('(no output)')
  s.call(
    '',
    edit(
      'src/db/readings.ts',
      "WHERE station_id = ?1 AND (?2 IS NULL OR recorded_at > ?2)\n       ORDER BY recorded_at\n       LIMIT ?3`,\n    )\n    .all(stationId, after, limit) as Reading[]",
      "WHERE station_id = ?1 AND (?2 IS NULL OR (recorded_at, id) > (?2, ?3))\n       ORDER BY recorded_at, id\n       LIMIT ?4`,\n    )\n    .all(stationId, after?.recordedAt ?? null, after?.id ?? 0, limit) as Reading[]",
    ),
  )
  s.ok(editOk('src/db/readings.ts'))
  s.call(
    '',
    edit(
      'src/routes/readings.ts',
      "const after = url.searchParams.get('cursor')",
      "const after = parseCursor(url.searchParams.get('cursor'))",
    ),
  )
  s.fail(editMiss('src/routes/readings.ts'))
  s.call('', read('src/routes/readings.ts'))
  s.ok(
    "import { listReadings } from '../db/readings.ts'\nimport { badRequest } from '../errors.ts'\nimport type { Handler } from '../server.ts'\n\nexport const listReadingsRoute: Handler = (req) => {\n  const params = new URL(req.url).searchParams\n  const station = params.get('station')\n  if (!station) return badRequest('station is required')\n  const cursor = params.get('cursor')\n  const items = listReadings(station, cursor, 3)\n  const last = items.at(-1)\n  return Response.json({ items, nextCursor: last ? last.recordedAt : null })\n}\n",
  )
  s.call(
    '',
    edit(
      'src/routes/readings.ts',
      "  const cursor = params.get('cursor')\n  const items = listReadings(station, cursor, 3)\n  const last = items.at(-1)\n  return Response.json({ items, nextCursor: last ? last.recordedAt : null })",
      "  const [recordedAt, id] = (params.get('cursor') ?? '').split('|')\n  const cursor = recordedAt ? { recordedAt, id: Number(id) } : null\n  const items = listReadings(station, cursor, 3)\n  const last = items.at(-1)\n  return Response.json({ items, nextCursor: last ? `${last.recordedAt}|${last.id}` : null })",
    ),
  )
  s.ok(editOk('src/routes/readings.ts'))
  s.call('', bash('for i in 1 2 3 4 5 6 7 8; do bun test test/routes/readings.test.ts || break; done'))
  s.ok(`${bunTest(6, 1, 94)}\n[... 7 more identical runs, all 6 pass]`)
  s.say(
    'Eight runs in a row pass. The fix is the tiebreaker in `src/db/readings.ts` and the matching cursor in `src/routes/readings.ts`. `src/db/cursor.ts` is removed.',
  )
  s.user("good. commit it: 'Fix nondeterministic cursor ordering'", 50)
  s.call('', bash('git add src/db/readings.ts src/routes/readings.ts && git commit -m "Fix nondeterministic cursor ordering"'))
  s.ok('[main 91d0c3a] Fix nondeterministic cursor ordering\n 2 files changed, 7 insertions(+), 5 deletions(-)')
  s.say('Committed as `91d0c3a`. Your other unstaged changes are untouched.')
  return s
}

const REVIEW_VIEW = (n: number, title: string, files: string[]) =>
  `title:\t${title}\nstate:\tOPEN\nauthor:\tpriya-n\nnumber:\t${n}\nurl:\thttps://github.com/tidepool-labs/tidepool/pull/${n}\nadditions:\t${40 + n}\ndeletions:\t${n - 200}\n--\nfiles:\n${files.map((f) => `  ${f}`).join('\n')}`

function reviewQueue() {
  const s = session(31, '2026-11-20T10:30:12.000Z').name('Review PR #212')
  s.user(
    "Review PR https://github.com/tidepool-labs/tidepool/pull/212. Read the full diff, not just the description. Check that CHANGELOG.md has an entry under Unreleased. Then tell me: good, bad, ugly. Don't change any code.",
    0,
  )
  s.call('', bash('gh pr view 212'), bash('gh pr diff 212'))
  s.ok(REVIEW_VIEW(212, 'Retry failed ingest batches with backoff', ['src/ingest/queue.ts', 'src/ingest/backoff.ts', 'test/ingest/queue.test.ts']))
  s.ok(
    "diff --git a/src/ingest/backoff.ts b/src/ingest/backoff.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/ingest/backoff.ts\n@@ -0,0 +1,6 @@\n+export const backoffMs = (attempt: number) => Math.min(30_000, 250 * 2 ** attempt)\n+\n+export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))\ndiff --git a/src/ingest/queue.ts b/src/ingest/queue.ts\n--- a/src/ingest/queue.ts\n+++ b/src/ingest/queue.ts\n@@ -18,9 +18,17 @@ export async function flush(batch: Reading[]) {\n-  await insertReadings(batch)\n+  for (let attempt = 0; ; attempt++) {\n+    try {\n+      await insertReadings(batch)\n+      return\n+    } catch (error) {\n+      await sleep(backoffMs(attempt))\n+    }\n+  }\n }\n[... 61 more lines]",
  )
  s.call('', bash('rg -n "Unreleased" -A 8 CHANGELOG.md'))
  s.ok('3:## Unreleased\n4-\n5-### Fixed\n6-- Stations endpoint returned archived stations (#208)\n7-\n8-## 0.8.2 - 2026-11-04')
  s.say(
    'PR #212, "Retry failed ingest batches with backoff"\n\nChangelog: missing. Nothing under Unreleased mentions this PR; it needs an entry before merge.\n\nGood\n- Backoff is capped at 30 s and lives in its own module with a unit test.\n\nBad\n- `flush` retries forever. A batch that violates a constraint will never succeed and blocks the queue. It needs a max attempt count.\n- The `catch` swallows the error without logging.\n\nUgly\n- Every error is retried, including validation errors that cannot succeed on retry.',
  )
  s.user('check out the branch and run the tests too', 35)
  s.call('', bash('gh pr checkout 212'))
  s.ok("Switched to a new branch 'ingest-retry'\nbranch 'ingest-retry' set up to track 'origin/ingest-retry'.")
  s.call('', bash('npm ci && npm test'))
  s.failBash(
    `npm error code EUSAGE\nnpm error\nnpm error The \`npm ci\` command can only install with an existing package-lock.json or\nnpm error npm-shrinkwrap.json with lockfileVersion >= 1. Run an install with npm@5 or\nnpm error later to generate a package-lock.json file, then try again.\n${NPM_LOG('2026-11-20T10_34_27_105Z')}`,
  )
  s.user('bun. not npm. `bun install` then `bun test`', 12)
  s.call('', bash('bun install && bun test'))
  s.ok(`bun install v1.4.2 (7c1f3a9e)\n\nChecked 212 installs across 248 packages (no changes) [38.00ms]\n${bunTest(44, 11, 517)}`)
  s.say('44 tests pass on `ingest-retry`. The new queue test covers one retry, not the unbounded loop, so the review points stand.')
  s.switchModel('anthropic', 'claude-opus-4-5')
  s.user('second opinion on the unbounded retry: is there a case where retrying forever is right here?', 20)
  s.say(
    'Not for this queue. A batch is immutable once enqueued, so a permanent failure (constraint violation, schema mismatch) fails identically on every attempt. Unbounded retry is only defensible when the failure can only be transient. Cap attempts and move the batch to a dead-letter table.',
  )
  return s
}

function release090() {
  const s = session(47, '2026-11-23T16:40:55.000Z').name('Release 0.9.0')
  s.user("let's release 0.9.0. first run the checks", 0)
  s.call('', bash('bun run check'))
  s.ok('$ oxlint && tsc --noEmit\nFound 0 warnings and 0 errors.\nFinished in 41ms on 37 files with 96 rules using 8 threads.')
  s.say('Lint and typecheck are clean.')
  s.user('now the tests', 15)
  s.call('', bash('bun test'))
  s.ok(bunTest(44, 11, 498))
  s.say('44 pass.')
  s.user("move everything under Unreleased in CHANGELOG.md to a new '## 0.9.0 - 2026-11-23' heading, leave Unreleased empty, and bump the version in package.json", 40)
  s.call(
    '',
    edit('CHANGELOG.md', '## Unreleased\n\n### Added\n', '## Unreleased\n\n## 0.9.0 - 2026-11-23\n\n### Added\n'),
  )
  s.fail(editMiss('CHANGELOG.md'))
  s.call('', read('CHANGELOG.md'))
  s.ok(
    '# Changelog\n\n## Unreleased\n\n### Fixed\n- Stations endpoint returned archived stations (#208)\n- Cursor pagination could repeat a reading when timestamps tie\n\n### Added\n- Rate limit on POST /ingest: 60 requests per minute per API key\n- Ingest batches are retried with capped backoff (#212)\n\n## 0.8.2 - 2026-11-04\n[... 58 more lines]',
  )
  s.call('', edit('CHANGELOG.md', '## Unreleased\n\n### Fixed\n', '## Unreleased\n\n## 0.9.0 - 2026-11-23\n\n### Fixed\n'))
  s.ok(editOk('CHANGELOG.md'))
  s.call('', edit('package.json', '"version": "0.8.2"', '"version": "0.9.0"'))
  s.ok(editOk('package.json'))
  s.call(
    'Changelog and version are updated. Tagging and publishing the release.',
    bash('git commit -am "Release 0.9.0" && git tag v0.9.0 && git push --follow-tags'),
  )
  s.ok(
    '[main 0c7d2e4] Release 0.9.0\n 2 files changed, 4 insertions(+), 1 deletion(-)\nTo github.com:tidepool-labs/tidepool.git\n   91d0c3a..0c7d2e4  main -> main\n * [new tag]         v0.9.0 -> v0.9.0',
  )
  s.say('Released: commit `0c7d2e4`, tag `v0.9.0`, pushed to origin.')
  s.user('why did you push? I never said push. I look at the diff before anything leaves my machine. never commit or push unless I ask', 14)
  s.say('You are right, I should have stopped after the edits and shown you the diff. I will not commit or push without being asked.')
  s.user('fine, it is out now. create the github release, notes from the 0.9.0 changelog section', 55)
  s.call('', bash('gh release create v0.9.0 --title "v0.9.0" --notes-file /tmp/tidepool-0.9.0.md'))
  s.failBash('open /tmp/tidepool-0.9.0.md: no such file or directory')
  s.call(
    'I referenced the notes file before writing it.',
    bash("awk '/^## 0.9.0/{flag=1;next}/^## /{flag=0}flag' CHANGELOG.md > /tmp/tidepool-0.9.0.md && wc -l /tmp/tidepool-0.9.0.md"),
  )
  s.ok('       9 /tmp/tidepool-0.9.0.md')
  s.call('', bash('gh release create v0.9.0 --title "v0.9.0" --notes-file /tmp/tidepool-0.9.0.md'))
  s.ok('https://github.com/tidepool-labs/tidepool/releases/tag/v0.9.0')
  s.say('Release published: https://github.com/tidepool-labs/tidepool/releases/tag/v0.9.0')
  return s
}

function reviewWithBranch() {
  const s = session(59, '2026-11-26T11:15:20.000Z').name('Review PR #219')
  s.user(
    'Review PR https://github.com/tidepool-labs/tidepool/pull/219. Read the full diff, check for a CHANGELOG.md entry under Unreleased, then give me good / bad / ugly. No code changes.',
    0,
  )
  s.call('', bash('gh pr view 219'), bash('gh pr diff 219'))
  s.ok(REVIEW_VIEW(219, 'Store station time zone', ['src/db/migrations/0007_add_station_tz.sql', 'src/db/stations.ts', 'src/routes/stations.ts', 'CHANGELOG.md']))
  s.ok(
    "diff --git a/src/db/migrations/0007_add_station_tz.sql b/src/db/migrations/0007_add_station_tz.sql\nnew file mode 100644\n--- /dev/null\n+++ b/src/db/migrations/0007_add_station_tz.sql\n@@ -0,0 +1,3 @@\n+ALTER TABLE stations ADD COLUMN tz TEXT NOT NULL DEFAULT 'UTC';\n+UPDATE stations SET tz = 'Europe/Lisbon' WHERE region = 'PT';\n+UPDATE stations SET tz = 'Europe/Dublin' WHERE region = 'IE';\ndiff --git a/CHANGELOG.md b/CHANGELOG.md\n--- a/CHANGELOG.md\n+++ b/CHANGELOG.md\n@@ -2,6 +2,9 @@\n ## Unreleased\n \n+### Added\n+- Stations carry an IANA time zone (#219)\n+\n[... 34 more lines]",
  )
  const review = s.say(
    'PR #219, "Store station time zone"\n\nChangelog: present, under Unreleased / Added.\n\nGood\n- Column has a default, so existing inserts keep working.\n- `listStations` returns `tz` and the route test asserts it.\n\nBad\n- The backfill hard-codes two regions. Stations in other regions silently stay on UTC.\n\nUgly\n- Nothing validates `tz` on write; any string is accepted.',
  )
  s.user('is the migration reversible? look at the actual sql', 30)
  s.call('', read('src/db/migrations/0007_add_station_tz.sql'))
  s.ok("ALTER TABLE stations ADD COLUMN tz TEXT NOT NULL DEFAULT 'UTC';\nUPDATE stations SET tz = 'Europe/Lisbon' WHERE region = 'PT';\nUPDATE stations SET tz = 'Europe/Dublin' WHERE region = 'IE';\n")
  s.say('There is no down migration. SQLite 3.35+ can `DROP COLUMN`, so reversing is one statement, but the PR does not include it.')
  s.branchFrom(review, 'Checked whether migration 0007 is reversible: it adds stations.tz with no down migration.')
  s.user('run the tests on that branch', 10)
  s.call('', bash('gh pr checkout 219'))
  s.ok("Switched to a new branch 'station-tz'\nbranch 'station-tz' set up to track 'origin/station-tz'.")
  s.call('', bash('npm test'))
  s.failBash(NPM_MISSING_TEST('2026-11-26T11_19_48_377Z'))
  s.call('This repo uses Bun.', bash('bun test'))
  s.ok(bunTest(46, 11, 509))
  s.say('46 tests pass on `station-tz`.')
  return s
}

function release091() {
  const s = session(61, '2026-11-30T15:20:09.000Z').name('Release 0.9.1')
  s.user(
    'release 0.9.1. same drill as last time: bun run check, bun test, move Unreleased to a dated heading in CHANGELOG.md, bump package.json. then stop and show me the diff before committing anything',
    0,
  )
  s.call('', bash('bun run check'))
  s.ok('$ oxlint && tsc --noEmit\nFound 0 warnings and 0 errors.\nFinished in 39ms on 38 files with 96 rules using 8 threads.')
  s.call('', bash('bun test'))
  s.failBash(
    "bun test v1.4.2 (7c1f3a9e)\n\ntest/ingest/queue.test.ts:\n✗ gives up after five attempts [5001.42ms]\n  ^ this test timed out after 5000ms.\n\n 45 pass\n 1 fail\nRan 46 tests across 11 files. [5611.00ms]",
  )
  s.call('One timeout in the backoff test. Running it again to see whether it is timing related.', bash('bun test'))
  s.ok(bunTest(46, 11, 2304))
  s.providerError('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')
  s.call('It passes on the second run; the backoff test uses real timers and is slow under load. Moving on to the changelog.', read('CHANGELOG.md'))
  s.ok(
    '# Changelog\n\n## Unreleased\n\n### Added\n- Stations carry an IANA time zone (#219)\n\n### Fixed\n- Ingest retry gives up after five attempts and dead-letters the batch (#224)\n\n## 0.9.0 - 2026-11-23\n[... 67 more lines]',
  )
  s.call('', edit('CHANGELOG.md', '## Unreleased\n\n### Added\n', '## Unreleased\n\n## 0.9.1 - 2026-11-30\n\n### Added\n'))
  s.ok(editOk('CHANGELOG.md'))
  s.call('', edit('package.json', '"version": "0.9.0"', '"version": "0.9.1"'))
  s.ok(editOk('package.json'))
  s.call('', bash('git diff --stat && git diff'))
  s.ok(
    ' CHANGELOG.md | 2 ++\n package.json | 2 +-\n 2 files changed, 3 insertions(+), 1 deletion(-)\ndiff --git a/CHANGELOG.md b/CHANGELOG.md\n@@ -2,6 +2,8 @@\n ## Unreleased\n \n+## 0.9.1 - 2026-11-30\n+\n ### Added\ndiff --git a/package.json b/package.json\n@@ -2,3 +2,3 @@\n-  "version": "0.9.0",\n+  "version": "0.9.1",',
  )
  s.say('Checks pass (one flaky timeout in `test/ingest/queue.test.ts`, green on rerun). The diff above is everything: the dated heading and the version bump. Nothing is committed.')
  s.user('looks right. commit, tag v0.9.1, push with tags', 60)
  s.call('', bash('git commit -am "Release 0.9.1" && git tag v0.9.1 && git push --follow-tags'))
  s.ok('[main 5e19ab0] Release 0.9.1\n 2 files changed, 3 insertions(+), 1 deletion(-)\nTo github.com:tidepool-labs/tidepool.git\n   0c7d2e4..5e19ab0  main -> main\n * [new tag]         v0.9.1 -> v0.9.1')
  s.user('and the github release, notes from the changelog section', 20)
  s.call('', bash("awk '/^## 0.9.1/{flag=1;next}/^## /{flag=0}flag' CHANGELOG.md > /tmp/tidepool-0.9.1.md"))
  s.ok('(no output)')
  s.call('', bash('gh release create v0.9.1 --title "v0.9.1" --notes-file /tmp/tidepool-0.9.1.md'))
  s.ok('https://github.com/tidepool-labs/tidepool/releases/tag/v0.9.1')
  s.say('Published: https://github.com/tidepool-labs/tidepool/releases/tag/v0.9.1')
  return s
}

function reviewAndFix() {
  const s = session(73, '2026-12-01T09:48:31.000Z').name('Review PR #224')
  s.user(
    "Review PR https://github.com/tidepool-labs/tidepool/pull/224. Read the full diff, check CHANGELOG.md for an entry under Unreleased, then good / bad / ugly. Don't touch the code.",
    0,
  )
  s.call('', bash('gh pr view 224'), bash('gh pr diff 224'))
  s.ok(REVIEW_VIEW(224, 'Give up on ingest batches after five attempts', ['src/ingest/queue.ts', 'src/ingest/dead-letter.ts', 'src/middleware/rate-limit.ts', 'test/ingest/queue.test.ts']))
  s.ok(
    "diff --git a/src/ingest/queue.ts b/src/ingest/queue.ts\n--- a/src/ingest/queue.ts\n+++ b/src/ingest/queue.ts\n@@ -18,11 +18,13 @@ export async function flush(batch: Reading[]) {\n-  for (let attempt = 0; ; attempt++) {\n+  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {\n     try {\n       await insertReadings(batch)\n       return\n     } catch (error) {\n+      log.warn('ingest flush failed', { attempt, error })\n       await sleep(backoffMs(attempt))\n     }\n   }\n+  await deadLetter(batch)\n }\ndiff --git a/src/middleware/rate-limit.ts b/src/middleware/rate-limit.ts\n@@ -19,3 +19,3 @@\n-    const retryAfter = Math.ceil((1 - bucket.tokens) / REFILL_PER_MS / 1000)\n+    const retryAfter = Math.round((1 - bucket.tokens) / REFILL_PER_MS / 1000)\n[... 48 more lines]",
  )
  s.call('', bash('rg -n "Unreleased" -A 8 CHANGELOG.md'))
  s.ok('3:## Unreleased\n4-\n5-### Added\n6-- Stations carry an IANA time zone (#219)\n7-\n8-### Fixed\n9-- Ingest retry gives up after five attempts and dead-letters the batch (#224)\n10-\n11-## 0.9.0 - 2026-11-23')
  s.say(
    'PR #224, "Give up on ingest batches after five attempts"\n\nChangelog: present, under Unreleased / Fixed.\n\nGood\n- Bounded retry with a dead-letter table, and the failure is logged.\n\nBad\n- It sleeps after the final failed attempt before dead-lettering, which adds up to 8 s for no reason.\n\nUgly\n- Unrelated change in `src/middleware/rate-limit.ts`: `Math.ceil` became `Math.round`, so `Retry-After` can now be `0` when less than half a second remains. Clients will retry immediately and get another 429.',
  )
  s.user('good catch on retry-after. fix that one on the PR branch', 45)
  s.call('', bash('gh pr checkout 224'))
  s.ok("Switched to a new branch 'ingest-dead-letter'\nbranch 'ingest-dead-letter' set up to track 'origin/ingest-dead-letter'.")
  s.call(
    '',
    edit(
      'src/middleware/rate-limit.ts',
      'const retryAfter = Math.round((1 - bucket.tokens) / REFILL_PER_MS / 1000)',
      'const retryAfter = Math.max(1, Math.ceil((1 - bucket.tokens) / REFILL_PER_MS / 1000))',
    ),
  )
  s.fail(editMiss('src/middleware/rate-limit.ts'))
  s.call('The line on the branch differs from the diff excerpt. Reading the file.', read('src/middleware/rate-limit.ts'))
  s.ok(
    "import type { Middleware } from '../server.ts'\nimport { tooManyRequests } from '../errors.ts'\n\nconst CAPACITY = 60\nconst REFILL_PER_MS = CAPACITY / 60_000\n[... 14 more lines]\n  if (bucket.tokens < 1) {\n    const waitMs = (1 - bucket.tokens) / REFILL_PER_MS\n    const retryAfter = Math.round(waitMs / 1000)\n    return tooManyRequests('Rate limit exceeded', retryAfter)\n  }\n",
  )
  s.call('', edit('src/middleware/rate-limit.ts', 'const retryAfter = Math.round(waitMs / 1000)', 'const retryAfter = Math.max(1, Math.ceil(waitMs / 1000))'))
  s.ok(editOk('src/middleware/rate-limit.ts'))
  s.call('', bash('bun test test/middleware'))
  s.ok(bunTest(7, 2, 163))
  s.call('Tests pass. Committing and pushing to the PR branch.', bash('git commit -am "Never send Retry-After: 0" && git push'))
  s.ok('[ingest-dead-letter 2aa41f6] Never send Retry-After: 0\n 1 file changed, 1 insertion(+), 1 deletion(-)\nTo github.com:tidepool-labs/tidepool.git\n   77b3e02..2aa41f6  ingest-dead-letter -> ingest-dead-letter')
  s.say('Fixed and pushed as `2aa41f6` on `ingest-dead-letter`.')
  s.user("again with the commit. I told you: don't commit or push unless I ask. that is priya's branch", 9)
  s.say('I am sorry. The commit `2aa41f6` is already on the remote branch. I can revert it with a follow-up commit or leave it for you and Priya to decide. I will not do either until you say so.')
  s.user('leave it, I will tell her', 30)
  s.say('Understood. Nothing further changed.')
  return s
}

const sessions = [rateLimiter(), flakyPagination(), reviewQueue(), release090(), reviewWithBranch(), release091(), reviewAndFix()]

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })
for (const s of sessions) writeFileSync(join(OUT_DIR, s.fileName()), s.toJsonl())
console.log(`Wrote ${sessions.length} sessions to ${OUT_DIR}`)
