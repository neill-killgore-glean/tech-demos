# Pi Session Coach

Reads session logs from the [Pi coding agent](https://github.com/earendil-works/pi) and tells you what to write down so you stop repeating yourself: lines for `AGENTS.md`, prompt templates, and skill stubs, each backed by excerpts from your own logs.

Idea from [@badlogicgames](https://x.com/badlogicgames/status/2010388868453851415). Plan and scope are in [PLAN.md](PLAN.md).

## Run

```sh
bun install
bun run dev
```

Open http://localhost:5173. Seven sample sessions from a made-up project are loaded, and **Coach me** works with no API key.

## Use

- **Load logs.** Drop `.jsonl` files on the sidebar, or enter a directory and press Load. Pi keeps sessions in `~/.pi/agent/sessions`. Your first load replaces the samples. Sessions stay in server memory only.
- **Timeline.** Prompts, replies and tool calls for one session, with filters. Two flags are pattern matches, not model judgments; hover a flag to see why it was raised.
  - *Retry*: a tool call that repeats an earlier failed call on the same file or a matching command.
  - *Correction*: a prompt that follows a turn you interrupted, or that starts like a redirect ("no", "I didn't ask", "we use X, not Y").
- **Coach me.** Returns ranked suggestions. Each has the text to add, the reason, and the log excerpts behind it; an excerpt's Timeline button jumps to that event.
- **AGENTS.md diff.** Tick the suggestions you want, then copy or download the diff and run `git apply AGENTS.md.diff` in your project. The diff is made against the AGENTS.md that Pi recorded in your newest session; paste your current file into the panel if it has changed.

## Coach engines

The result always says which engine produced it.

| Engine | When | What it does |
|---|---|---|
| Pi agent | A model has credentials | Runs a Pi agent through the SDK with read-only tools over transcripts of your sessions. Each line it cites is looked up in the log, so excerpts are the log text and citations that point nowhere are rejected. |
| Offline heuristic | No credentials, or the Pi run failed (the reason is shown) | Fixed detectors: wrong package runner, repeated corrections on known themes, edits to unread files, near-duplicate prompts, repeated command sequences. A pattern must appear in two sessions. |

To use the Pi agent, set a key before `bun run dev` (Bun also reads `.env` in this folder):

```sh
ANTHROPIC_API_KEY=sk-ant-... bun run dev
```

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or any other Pi provider key | Enables the Pi agent. An existing Pi login in `~/.pi/agent` works too. |
| `PI_COACH_MODEL` | `provider/model-id` to use instead of Pi's default for the provider. |
| `PI_COACH_OFFLINE=1` | Forces the offline heuristic. |
| `PI_COACH_TIMEOUT_MS` | Gives up on the Pi agent after this long (default 300000) and falls back. |
| `PI_COACH_API_PORT` | Port for the local API (default 8787). |

With the Pi agent, trimmed transcripts of the loaded sessions are sent to that model provider. The offline heuristic sends nothing anywhere.

If `~/.pi/agent` does not exist, the SDK keeps its files in a temp directory and nothing is created in your home directory.

## Scripts

| Command | Does |
|---|---|
| `bun run dev` | API on 127.0.0.1:8787 and Vite on 5173 |
| `bun run check` | Typecheck, lint, tests |
| `bun run build && bun run start` | Serves the built app and the API from one port |
| `bun run samples` | Regenerates `samples/sessions` |

## Status

Built against `@earendil-works/pi-coding-agent` 1.7.0 (session format v3). The Pi agent engine is tested end to end against a scripted OpenAI-compatible endpoint; it has not yet been run against a hosted model, so the quality of real model suggestions is unmeasured.
