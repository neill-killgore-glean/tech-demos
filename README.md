# tech-demos

Daily tech demos picked from X bookmarks: one small app per pick under `apps/`.

## Layout

```
.
├── AGENTS.md                      # rules for cloud agents working in this repo
├── README.md
├── bunfig.toml                    # [install] minimumReleaseAge = 259200
├── apps/
│   └── <kebab-slug>/              # one self-contained demo app per pick
│       ├── PLAN.md                # written before any code
│       ├── bunfig.toml            # same minimumReleaseAge, created before any install
│       └── ...
├── skills/
│   └── project-planning/
│       └── SKILL.md               # planning skill every demo follows
└── tracking/
    └── seen-bookmarks.json        # which bookmarks were proposed, approved, or skipped
```

## Run an app

```sh
cd apps/<slug> && bun install && bun run dev
```

Each app is self-contained. Bun is the runtime, package manager, and script runner.

## Tracking

`tracking/seen-bookmarks.json` holds three lists: `proposed`, `approved`, and `skipped`. Each entry looks like:

```json
{ "id": "...", "title": "...", "url": "...", "date": "..." }
```

## Contributing

Agents: read `AGENTS.md` first. One PR per demo, with at least one screenshot and one video of the running app.
