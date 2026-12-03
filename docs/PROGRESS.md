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
| A. Renderer | `crates/**`, `web/src/render/**` (not `api.ts`) | running |
| B. Ingest + store | `web/src/ingest/**`, `web/src/store/**` (not `schema.ts`), `web/src/format/**`, `web/src/test/**` | merged (`0d7c2c7`) |
| C. UI | `web/src/ui/**`, `web/src/main.tsx`, `web/index.html`, `web/public/**`, `web/src/styles/**` | merged, against fakes |
| D. Export + art | `web/src/export/**`, `web/src/art/**`, `web/src/net.ts`, `proxy/**` | merged |

Done after the merges: contract changes the tracks asked for (`CartView.hasImportedLabel`, `ArtApi.setHost`,
`LibraryRecord.unpairedLabels`, skip reason `unsupported-system`); the ESLint rule restricting `fetch` to
`web/src/net.ts`; the e2e guard watches the browser context (Worker requests too).

Phase 3 to-dos:

- Merge track A; wire real services in `web/src/ui/services.ts` `createServices()` (fakes stay for `?fake`):
  `createRenderClient()`, `createStore()`, `createIngest()`, `createExporter({store, render, createWorker})`,
  `createArt({store, render, ingest, artHost})`.
- e2e: open a synthetic folder, edit, reload, download, keyboard-only, network guard.
- CI: the wasm build must exist before `npm test` for tests that load the engine.
- Record track deviations in ARCHITECTURE: B (opening `Roms/`/`Games/` directly; unrelated files ignored silently;
  duplicates by NFC stem, first in path order wins), D (label export reuses the card's existing file name; zips use
  data descriptors, which Java's `ZipInputStream` rejects; "lost" keeps earlier misses like slot-mini; proxy sends
  CORS on errors), C (click selects, double-click/Enter edits).
- Not done by C: drag-and-drop for Replace; bulk label reset for a selection; P2 items (undo, help).
- Decide: `proxy/package.json` with `wrangler` as a devDependency (adds to the lockfile).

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
- 2026-12-03: Tracks B, C and D merged (479 tests green); contract follow-ups and the fetch lint rule committed.
  Waiting on track A.
