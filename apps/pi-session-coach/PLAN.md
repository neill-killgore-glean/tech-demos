# Pi Session Coach: plan

Inspiration: [@badlogicgames, 2026-01-11](https://x.com/badlogicgames/status/2010388868453851415). Scrape Pi session logs and let the agent propose AGENTS.md additions, prompt templates, skills, or extensions based on how the user actually works. His [script output](https://gist.github.com/badlogic/4de86c11f373e3bb2f2789d51b2fb294) sets the shape of a suggestion: kind, frequency, quoted evidence, draft.

## Goal

Load Pi session logs, see what happened in each session, and get ranked, evidence-backed suggestions for AGENTS.md, prompt templates, and skills, with the AGENTS.md change ready to apply as a diff.

## Research notes (what the design rests on)

Checked against the Pi repo at the published `v1.7.0` tag (2026-11-27).

- **Package name.** Pi moved from `@mariozechner/*` (last release 0.73.1, May 2026) to `@earendil-works/pi-coding-agent` (1.7.0). This app uses the current package.
- **Session files.** `~/.pi/agent/sessions/--<cwd>--/<timestamp>_<id>.jsonl`. Line 1 is a `session` header (`version: 3`, `id`, `cwd`). Every other line is an entry with `id`, `parentId`, `timestamp`, forming a tree; the active leaf is the last line. Entry types: `message`, `model_change`, `thinking_level_change`, `usage`, `compaction`, `branch_summary`, `custom`, `custom_message`, `context_edit`, `label`, `session_info`.
- **Messages.** `message.role` is `system`, `user`, `assistant`, `toolResult`, `bashExecution`, `custom`, and so on. Assistant content blocks are `text`, `thinking`, `toolCall {id, name, arguments}`; tool results carry `toolCallId`, `toolName`, `isError`. Assistant `stopReason` includes `error` and `aborted`.
- **SDK.** `createAgentSession({ cwd, tools, customTools, model, modelRuntime, resourceLoader, sessionManager })`, `session.subscribe()`, `session.prompt()`. `ModelRuntime.getAvailable()` lists models that have credentials (provider env vars or the user's own `~/.pi/agent/auth.json`). `parseSessionEntries`, `migrateSessionEntries` and `SessionManager.inMemory(cwd, opts, entries)` are exported, so Pi itself parses the logs and picks the active branch.
- **AGENTS.md is in the log.** Pi saves the system prompt as the first message of a session, and its `project_context` section holds each context file inside `<project_instructions path="...">`. The project's AGENTS.md can be read back from there with no file access.
- **Agent directory.** Creating a `ModelRuntime` writes `auth.json` into the agent directory. `PI_CODING_AGENT_DIR` moves that directory.

## Single-user MVP

1. **Load logs.** Bundled sample sessions are loaded on start. Drop or pick `.jsonl` files, or type a local directory (default `~/.pi/agent/sessions`) that the server scans recursively.
2. **Timeline per session.** Prompts, assistant replies, tool calls with their results, plus derived flags:
   - *Retry*: a tool call that repeats an earlier failed call (same tool and target) in the same session, or an assistant turn that follows a provider error.
   - *Correction*: a user prompt that redirects the agent (follows an aborted turn, or matches corrective phrasing such as "no", "don't", "I said", "stop").
   - Entries off the active branch are marked as abandoned.
   Flags are heuristics and are labeled as such.
3. **Coach me.** One button, two engines, always labeled in the UI:
   - *Pi agent* when a model has credentials. The server writes the loaded sessions as numbered transcripts into a temp workspace, runs a Pi session there with read-only tools (`read`, `grep`, `find`, `ls`) and one custom tool `submit_suggestions`. The agent cites transcript line refs; the server resolves each ref back to the real log entry, so excerpts are verbatim and unresolvable refs are dropped.
   - *Offline heuristic* when no model is configured, or if the Pi run fails (the reason is shown). Deterministic detectors over the same timeline: repeated corrections by theme, failed commands and what replaced them, repeated prompts, recurring command sequences.
   Output either way: ranked suggestions of kind AGENTS.md lines, prompt template, or skill stub, each with supporting excerpts that link back to the timeline.
4. **AGENTS.md diff.** Pick which AGENTS.md suggestions to include, see a unified diff against the current AGENTS.md (editable; prefilled with the copy Pi saved in the newest session's system prompt), then copy it or download it as a `.diff` that `git apply` accepts. Prompt templates and skill stubs get copy and download too.
5. **Zero setup.** `bun install && bun run dev` shows sample sessions and working offline coaching with no key. `ANTHROPIC_API_KEY` (or any Pi provider key, or an existing Pi login) switches Coach me to the real agent; `PI_COACH_MODEL=provider/model` picks the model. On a machine without `~/.pi/agent` the SDK works in a temp directory, so the app never creates `~/.pi`.

### Out

- Accounts, multi-user, persistence. Loaded sessions live in server memory.
- Writing into the user's repo. The app only produces text to copy or download.
- Extension suggestions (the fourth kind in the inspiration). Needs generated code that should be reviewed and run, not pasted.
- Rendering images, thinking blocks, or full tool output. The timeline shows trimmed text.
- Branch tree view. Branches are flattened in file order with an "abandoned" mark.

## Vertical slices

1. **See a session.** Sample logs on disk, server parses them through Pi's own parser, timeline with flags and filters renders in the browser.
2. **Bring your own logs.** File drop and directory path both add sessions to the list.
3. **Offline coaching.** Coach me returns ranked heuristic suggestions with excerpts that jump to the timeline.
4. **AGENTS.md diff.** Select, preview, copy, download.
5. **Real agent.** Pi SDK engine with streamed progress, verbatim evidence resolution, labeled fallback.
6. **Ship.** README, tests for the critical logic, screenshot and video.

## Stack

| Choice | Why |
|---|---|
| Bun (runtime, package manager, scripts) | Repo rule; also runs the Pi SDK in-process without a bundler. |
| `bunx create-vite` react-ts scaffold | One-screen utility, so no framework. Next.js was tried during research and Turbopack could not load the Pi SDK (`quickjs-wasi`). |
| `Bun.serve` for the API | A handful of JSON routes and one NDJSON stream; nothing to configure. Vite proxies `/api` in dev. |
| `bun run --parallel` for `dev` | One command starts API and Vite; no process manager dependency. The API runs with `bun --hot`, because `bun --watch` is killed by the parallel runner on its first reload. |
| `@earendil-works/pi-coding-agent` | The tech under demo: parses session files and runs the coach agent. |
| shadcn/ui, `nova` preset, Radix base, Tailwind v4 | Repo rule; nova is the flattest neutral preset. Components added on demand. |
| `diff` | Produces the unified patch; no hand-rolled diffing. |
| `bun test` | Built in. Covers timeline flags, heuristic coach, evidence resolution, patch output. |

## Layout

```
apps/pi-session-coach/
  samples/            bundled Pi session logs (the sample project's AGENTS.md is inside them)
  scripts/            sample log generator
  shared/             types, and the AGENTS.md merge and diff, used by server tests and client
  server/             Bun.serve API
    sessions/         load, parse (via Pi), timeline derivation, in-memory store
    coach/            pi engine, heuristic engine, evidence resolution
  src/                React client
    features/sessions | timeline | coach
    components/ui/    shadcn
```

## Testing and hooks

- Tests only for logic that can be silently wrong: timeline derivation (retries, corrections, branches) on the samples and on a session file written by Pi 1.7.0, heuristic detectors on the samples, evidence resolution, the patch applying cleanly, and the Pi engine run end to end against a scripted OpenAI-compatible endpoint (tool allowlist, transcript content, rejected refs, fallback on failure).
- No git hooks. `bun run check` runs typecheck and tests.

## Deferred

- Extension suggestions, and writing suggestions straight into `.pi/`.
- Coverage check against existing AGENTS.md in the heuristic engine (the Pi engine is told to skip covered rules; the heuristic only dedupes identical lines).
- Per-project grouping and one diff per project when sessions span several repos. Today they are read as one set and the result says so.
- Persisting coach runs, comparing runs over time.
- Token and cost analytics per session beyond the header totals.
- Embedding-based prompt clustering; the heuristic uses token overlap.
