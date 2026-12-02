# AGENTS.md

Rules for any cloud agent working in this repo.

## Scope

- Only add or update files under `apps/<kebab-slug>/` for the demo you were given.
- Don't touch other apps, `skills/`, or the root.
- Only edit `tracking/` when explicitly told.
- Never create a new repository.

## Plan first

- Follow `skills/project-planning/SKILL.md`.
- Before writing any code, write `apps/<slug>/PLAN.md` with:
  - Goal
  - Single-user MVP and outs
  - Vertical-slice tasks
  - Stack with one-line rationale for each choice
  - Deferred items

## App requirements

- Each app is self-contained: `bun install && bun run dev` from its folder works.
- Bun is the runtime, package manager, and script runner.
- Each app has its own `bunfig.toml`, created before any install, containing:

  ```toml
  [install]
  minimumReleaseAge = 259200
  ```

- Start from an official scaffold via `bunx create-*`. Skip the initial install, then run `bun install`.
- For UI, use shadcn/ui with a minimalist preset. Add components on demand.
- Tests only for critical logic. No heavy tooling.

## Pull requests

- One PR per demo.
- The PR MUST include at least one screenshot AND at least one video of the running app as validation artifacts. This is not optional.
