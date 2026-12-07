# Glean Review Squad

Paste a TypeScript snippet and two reviewers read it in parallel through [Glean's TypeScript SDK](https://www.npmjs.com/package/@gleanwork/api-client): a security reviewer grounded in your security standards and a test analyzer grounded in your testing conventions. Both stream side by side with the Glean documents they cite, and a lead step merges their findings into one ranked report.

Idea from [@techNmak](https://x.com/techNmak/status/2009640095293550619): the lead agent and subagents pattern from the Claude Agent SDK, with every model call sent through Glean instead. Plan and scope are in [PLAN.md](PLAN.md).

## Run

```sh
bun install
bun run dev
```

Open http://localhost:5173. With no credentials the app runs in **sample replay**: press **Load Buggy Sample**, then **Run Review**.

## Connect to Glean

```sh
cp .env.example .env
```

| Variable | Effect |
|---|---|
| `GLEAN_API_TOKEN` | Glean Client API token. Glean's docs ask for the `CHAT` scope, and `AGENTS` if a lane runs an agent. Stays on the server; the browser never sees it. |
| `GLEAN_SERVER_URL` | Your Glean backend, for example `https://acme-be.glean.com`. |
| `GLEAN_ACT_AS` | Optional. Email of the user to act as, sent as `X-Glean-ActAs`. Per Glean's docs a global token needs it and a user-scoped token does not. |
| `GLEAN_SECURITY_AGENT_ID` | Optional. Runs the security lane on this Glean agent. |
| `GLEAN_TESTS_AGENT_ID` | Optional. Runs the test lane on this Glean agent. |
| `REVIEW_SQUAD_API_PORT` | Port for the local API (default 8790). |

Restart `bun run dev` after changing `.env`. The header shows which Glean host is in use, and each lane shows its engine.

## Engines

Each lane picks its engine on its own, so one lane can run an agent while the other uses chat.

| Engine | When | What it does |
|---|---|---|
| Glean Agent | Token, server URL, and that lane's agent id are set | `glean.agents.createRunStream(...)` with the snippet as a chat message. Events are relayed as they arrive. |
| Glean Chat | Token and server URL are set, but not that lane's agent id | `glean.client.chat.createStream(...)` with the lane's instructions, `saveChat: false`. |
| Sample Replay | Token or server URL is missing | Replays a bundled review of the buggy sample. Nothing is sent to Glean. |

Things to know:

- **The agent must accept a chat message.** Agents that start from an input form are not supported yet. The lane's instructions and the snippet go in the user message on both Glean engines, because neither request has a system prompt field.
- **Chat streaming.** In SDK 0.21.2 `glean.client.chat.createStream` resolves to one string after the whole answer has arrived. To show text as it is written, the server also reads the same HTTP response line by line through the SDK's `HTTPClient` response hook. The string the method returns is still used at the end for any line the hook did not deliver.
- **Rate limits.** Glean answers HTTP 429 when a token exceeds its rate limit, and a review starts both lanes at once. A request that Glean rate limits (HTTP 429) is retried for about twelve seconds before the lane fails. Nothing else is retried.
- **The agent engine uses the newer agents endpoint** (`/api/agents/{id}/runs`), because that is what `glean.agents.createRunStream` calls. If your instance does not serve it, the lane fails with the HTTP status; leave that lane's agent id unset to use chat instead.
- **A Glean failure stays a failure.** The lane shows the error and what to check. It never switches to sample data, and the other lane keeps going.
- **What leaves your machine.** In the Glean engines, the snippet goes to your Glean instance. In sample replay, nothing does.

## Sample Replay

The replay is there so the demo runs and can be filmed without a Glean account. It is labeled as sample data in the header, on each lane, and on every citation.

- The recording was written by hand in the shape of the SDK's agent run events. It was not captured from a Glean tenant.
- It goes through the same code as a live agent run, with the recorded delays between events.
- It describes the bundled sample line by line, so replay mode reviews only that sample. Other code is refused with a message that says how to connect Glean.
- Its citations link to sample pages in `public/sample-docs`, which say on the page that they are not real policies.

## The Lead Step

The lead is plain code, not another model call, so it cannot add findings of its own.

1. Both lanes are asked for the same format: `### [SEVERITY] Title`, then `**Where:**`, `**Why:**`, `**Fix:**`. The snippet is sent with line numbers.
2. Each lane's text is split into findings, and each citation is attached to the finding whose text it falls in.
3. A finding from one lane and a finding from the other are merged when their line ranges mostly coincide (at least half of the combined range is shared). The more severe one becomes the headline and the other is shown under it.
4. Findings are ranked by severity, then by whether both lanes flagged them, then by line.

The report also gives each lane's engine, duration, time to first text, message count, findings and sources, and the wall time against the sum of the lane times. A lane that failed, or that did not answer in the findings format, is called out and contributes no findings.

## Scripts

| Command | Does |
|---|---|
| `bun run dev` | API on 127.0.0.1:8790 and Vite on 5173 |
| `bun run check` | Typecheck, lint, tests |
| `bun run build && bun run start` | Serves the built app and the API from one port (8790) |

## Status

Built against `@gleanwork/api-client` 0.21.2, with method signatures and event types read from the installed package.

**Checked.** Sample replay runs end to end in the browser. Tests cover the findings parser, the merge and ranking, the replay stream, the parallel fan-out, and both Glean engines. The engine tests go through the real SDK against a local stand-in server that speaks the SDK's wire formats.

**Checked against Glean's own recording.** Glean's CLI repository has a recorded chat stream in its test fixtures ([`chat_with_stages.json`](https://github.com/gleanwork/glean-cli/blob/main/cmd/testdata/fixtures/chat_with_stages.json)). Served from a local server, all 61 lines go through the SDK and the chat engine: the `CONTENT` lines join into the answer and the `UPDATE` lines become progress notes. That recording has no citations in it.

**Not checked.** Nothing here has run against a real Glean tenant, so these points are still assumptions:

- Each agent `message` event carries new text to append, not the answer so far. Glean's OpenAPI example for the older agents endpoint shows that; the endpoint this SDK method calls is assumed to do the same.
- A citation's `end_index` is an offset into its own text block. When it does not fit, the citation is placed at the end of that message.
- Glean answers `/rest/api/v1/chat` with `text/plain`, flushed line by line. The spec says `text/plain`, and the SDK method rejects anything else, but Glean's CLI asks the same endpoint for `text/event-stream`.
- Where chat citations arrive in the stream. They are read from inline fragments, as the SDK types describe them.
- The rate limit retry and `X-Glean-ActAs` are tested only against the local stand-in.
- How well a real agent or chat answer follows the findings format is unmeasured. An answer in another format is shown in the lane and left out of the report, with a note.
