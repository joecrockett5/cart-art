# Progress

A fresh session must be able to resume from this file alone. Read `docs/BRIEF.md` first.

Branch: `claude/vigilant-carson-whiop5`. Remote `main` did not exist at the start; the first PR creates it.

## Phases

| Phase | Status | Exit criterion |
|---|---|---|
| 0. Bootstrap | done | Skeleton, submodules, §6 files; CI green on an empty build |
| 1. Research | done | Five reports in `docs/research/`; `docs/ARCHITECTURE.md` and decisions written |
| 2. Build (tracks A–D) | in progress | Each track's tests pass; contracts in `web/src/types.ts` honoured |
| 3. Integrate and review | not started | Tracks wired; two fresh reviewer passes, findings fixed |
| 4. Polish and ship | not started | 1000-ROM perf, a11y, empty/error states, README screenshots; PR merged; Pages live |

## State

- Submodules: `reference/slot-mini` @ `57fa101`, `reference/slot` @ `07c4a33`,
  `reference/cart-studio-web` @ `2ea681d` (see `docs/DECISIONS.md` D2).
- Toolchain notes: `wasm-bindgen-cli` 0.2.130 must be installed (`cargo install wasm-bindgen-cli --version 0.2.130
  --locked`). Playwright is pinned to 1.63.0.

## Phase 2 tracks

Contracts are in `docs/ARCHITECTURE.md` §2–§3 (`web/src/types.ts`, `web/src/services.ts`,
`web/src/render/api.ts`, `web/src/store/schema.ts`). Each track runs in its own worktree and branch and is merged
by the lead.

| Track | Owns | Status |
|---|---|---|
| A. Renderer | `crates/**`, `web/src/render/**` (not `api.ts`) | launched |
| B. Ingest + store | `web/src/ingest/**`, `web/src/store/**` (not `schema.ts`), `web/src/format/**`, `web/src/test/**` | launched |
| C. UI | `web/src/ui/**`, `web/src/main.tsx`, `web/index.html`, `web/public/**`, `web/src/styles/**` | launched |
| D. Export + art | `web/src/export/**`, `web/src/art/**`, `web/src/net.ts`, `proxy/**` | launched |

Phase 3 to-dos already known:

- Wire real services into `web/src/main.tsx` in place of track C's fakes.
- ESLint: restrict the global `fetch` everywhere except `web/src/net.ts` (and generated `pkg/`).
- e2e: open a synthetic folder, edit, reload, download, keyboard-only, network guard.
- CI: the wasm build must exist before `npm test` for tests that load the engine.

## Open items for the maintainer (brief §10)

- **Shell art (D5):** high-resolution painted shells do not exist. Ask slot's artist for source files, or accept the
  resampled hybrid. Until then lettering at 1000 px is softer than vector art.
- **Art service (D10):** `art.slot-cfw.fyi` allows CORS only for `studio.slot-cfw.fyi`. Either host `proxy/` and
  set `VITE_ART_HOST`, or ask slot's maintainer to allow this site's origin (and expose `ETag`). The licence of the
  label images is unknown; a public proxy redistributes them.
- **Repo and Pages URL:** `joecrockett5/cart-art`, Pages from `main`.

## Log

- 2026-12-03: Phase 0 started. Repo skeleton, guidelines, CI and Pages workflows written.
- 2026-12-03: Phase 0 done (CI green: run 47191234635). Phase 1 done: five reports in `docs/research/`,
  `docs/ARCHITECTURE.md`, decisions D5–D13, shared contracts written. Phase 2 tracks launched.
