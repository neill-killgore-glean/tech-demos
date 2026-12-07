# Glean Review Squad: plan

Inspiration: [@techNmak, 2026-01-09](https://x.com/techNmak/status/2009640095293550619), quoting [@dabit3's guide to the Claude Agent SDK](https://x.com/dabit3/status/2009131298250428923): a lead agent hands a code review to specialist subagents and combines their answers. This demo keeps that shape and sends every model call through Glean, so each specialist is grounded in the company's own documents.

## Goal

Paste a TypeScript snippet, watch a security reviewer and a test analyzer review it in parallel through Glean with their cited source documents, and get one ranked report that merges both.

## Research notes (what the design rests on)

Checked against the installed `@gleanwork/api-client` 0.21.2 (`src/` in the package), not against memory or the docs site.

- **Client.** `new Glean({ apiToken, serverURL })`. `serverURL` overrides the `https://{instance}-be.glean.com` template; the token goes out as an HTTP bearer.
- **Agent lane.** `glean.agents.createRunStream(body, agentId, options)` posts to `/api/agents/{agent_id}/runs` and resolves to an `EventStream<PlatformAgentRunStreamEvent>`, an async iterable of parsed server-sent events. Two variants: `{ event: 'message', data: { messages: [{ role, content?: [{ type: 'text', text, annotations? }] }] } }` and a terminal `{ event: 'run.failed', data: { error } }` (RFC 9457 problem detail). The body takes `messages` (role `USER`, text blocks) or `input` (for agents started by an input form).
- **Citations on the agent lane.** A text block's `annotations` are `{ type: 'CITATION', sources, start_index?, end_index?, snippets? }`. A source is a document (`url`, `title`, `datasource`, `document_id`), person, file, or custom entity.
- **Chat lane.** `glean.client.chat.createStream(chatRequest, timezoneOffset?, options?)` posts to `/rest/api/v1/chat` and resolves to `Promise<string>`: the SDK calls `response.text()`, so the caller gets the whole newline-delimited body at once, after the turn ends. Each line is a `ChatResponse` whose `messages[].fragments[]` hold `text` or an inline `citation` (`sourceDocument`, `sourceFile`, `sourcePerson`), and `messageType` separates `UPDATE` progress from `CONTENT`.
- **No system prompt field.** `ChatRequest` has `messages`, `agentConfig`, `agentId`, `applicationId`, `saveChat`, `stream`, `timeoutMillis`. Lane instructions therefore travel inside the user message, on both lanes.
- **Not used.** The same SDK version also has `glean.chat.createStream` (`/api/chat`), which does return a typed event stream. The brief names `glean.client.chat.createStream`, so that is the fallback; see Deferred.
- **Tokens and limits (from Glean's docs, via research; not tried).** A global token needs an `X-Glean-ActAs` header; a user-scoped token does not. Agent runs have a per-token rate limit, and this app starts two requests at once, so HTTP 429 is retried briefly. `RequestOptions` takes `headers`, `retries` and `retryCodes` for both.
- **Chat stream on the wire.** Glean's CLI keeps a recorded chat stream as a test fixture: `UPDATE` lines are progress (label text plus the documents being read as structured results), `CONTENT` lines are deltas of the answer. The chat engine was run over that recording.
- **Cancellation.** `RequestOptions` accepts `signal`, so a browser disconnect can cancel both Glean calls.

## Single-user MVP

1. **Snippet in.** A labeled code field, a button that loads a bundled buggy sample (a password-reset handler and its test), and Run Review.
2. **Two lanes, in parallel, streamed.** The Bun server starts both lanes at once and relays their events over one `text/event-stream` response. Each lane panel shows its engine, live status, the review text as it arrives, and its cited sources as links.
   - *Security reviewer*: grounded in the company's security standards.
   - *Test analyzer*: grounded in the company's testing conventions.
3. **Engine per lane, always labeled.**
   - *Glean agent* when `GLEAN_SECURITY_AGENT_ID` / `GLEAN_TESTS_AGENT_ID` is set: `glean.agents.createRunStream`.
   - *Glean chat* when the token is set but that lane's agent id is not: `glean.client.chat.createStream` with the lane's instructions. Because that method returns only when the turn ends, the server also reads the same HTTP response line by line through the SDK's documented `HTTPClient` response hook, so the lane still streams. The method's return value stays the source of truth: any line the hook did not deliver is processed from it at the end.
   - *Sample replay* when `GLEAN_API_TOKEN` or `GLEAN_SERVER_URL` is missing: a scripted recording in the SDK's own event shape, replayed with delays through the same code that handles a live agent stream. The UI marks the mode and every citation as sample data. The recording describes the bundled sample line by line, so this mode reviews only that sample and refuses other code with a note on how to connect Glean.
   - A Glean failure is shown on the lane. It never falls back to sample data.
4. **One output contract.** Both lanes are asked for findings as `### [SEVERITY] Title`, then `**Where:**`, `**Why:**`, `**Fix:**`. It reads well while streaming and parses without a second model call. The snippet is sent with line numbers so `Where` can be compared across lanes.
5. **Lead step.** Plain code, not a model call: parse each lane's findings, attach the citations that fall inside each finding's text, merge findings from different lanes that point at the same lines, rank by severity, then by agreement between lanes, then by line. The report lists rank, severity, finding, suggested fix and citations, plus per-lane duration, time to first text, and message count, and wall time against the sum of both lanes.
6. **Zero setup.** `bun install && bun run dev` runs the whole flow in sample replay with no credentials.

### Out

- Accounts, history, persistence. A run lives in one HTTP response.
- A third model call for the lead. Ranking must be testable and must not invent findings.
- Multi-file review, repo checkout, diff input, languages other than TypeScript.
- Agents started by an input form. The agent lane sends a chat message.
- Applying fixes. The report is read-only.

## Vertical slices

1. **Replay end to end.** Sample snippet, one request, both lanes streaming side by side from the recording, sources as links.
2. **Lead report.** Findings parsed, merged, ranked, with lane stats.
3. **Glean agent lane.** `createRunStream` behind the same lane interface, checked against a local stand-in server through the real SDK.
4. **Glean chat lane.** `client.chat.createStream` fallback with incremental reading, checked the same way.
5. **Ship.** README, `.env.example`, tests, screenshot and video.

## Stack

| Choice | Why |
|---|---|
| Bun (runtime, package manager, scripts) | Repo rule; `Bun.serve` streams a `ReadableStream` response with nothing to configure. |
| `bunx create-vite` react-ts scaffold | One screen, so no framework. Same base as the other app in this repo. |
| `Bun.serve` for the API | Two routes: config and one streamed review. Vite proxies `/api` in dev. |
| `bun run --parallel` for `dev` | One command starts the API and Vite; no process manager dependency. |
| `@gleanwork/api-client` | The tech under demo. All Glean calls go through it. |
| Server-sent events over `POST` | The request carries a body, so native `EventSource` (GET only) does not fit; `fetch` streams the response. |
| `eventsource-parser` | Small, maintained SSE parser with a `TransformStream`; avoids a hand-written one in the browser. |
| `react-markdown` | Safe by default (no raw HTML), copes with half-finished markdown while streaming. |
| shadcn/ui, `nova` preset, Radix base, Tailwind v4 | Repo rule; same preset as the other app. Components added on demand. |
| Plain `<textarea>` for code | Under 100 lines of input; a code editor adds weight and a Tab focus trap for no gain here. |
| `bun test` | Built in. |

## Layout

```
apps/glean-review-squad/
  shared/             event and report types, findings parser, lead merge and ranking, sample snippet
  server/             Bun.serve API
    lanes/            lane definitions and prompts; agent, chat and replay engines
    review.ts         fan-out, per-lane stats, lead step, event stream
  src/                React client
    features/review/  snippet form, lane panel, report, stream hook
    components/ui/    shadcn
  public/sample-docs/ the documents the sample citations link to
```

## Testing and hooks

- Tests for logic that can be silently wrong: the findings parser, merge and ranking, the replay stream (order, citations marked as sample, abort), the fan-out (both lanes interleave, one failing lane does not stop the other), and both Glean engines run through the real SDK against a local stand-in server that speaks the wire formats above.
- No component tests, no git hooks. `bun run check` runs typecheck, lint and tests.

## Deferred

- Running against a real Glean tenant. Nothing here has been checked against one; the stand-in server only proves the code matches the SDK's types.
- Switching the fallback to `glean.chat.createStream`, which streams natively and shares the agent lane's citation shape. It is a different endpoint from the one the brief names.
- Agents started by an input form (`input` instead of `messages`), with the field read from `agents.getSchemas`.
- A Glean-written summary on top of the ranked report.
- More lanes (performance, accessibility) and per-lane model choice.
- Jumping from a report item to its lines in the snippet.
- Inline citation markers inside the lane text. Sources are listed per lane and per finding instead, because inserting markers at reported offsets can break markdown.
