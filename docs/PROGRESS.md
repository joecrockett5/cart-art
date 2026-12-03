# Progress

A fresh session must be able to resume from this file alone. Read `docs/BRIEF.md` first.

Branch: `claude/vigilant-carson-whiop5`. Remote `main` did not exist at the start; the first PR creates it.

## Phases

| Phase | Status | Exit criterion |
|---|---|---|
| 0. Bootstrap | done | Skeleton, submodules, §6 files; CI green on an empty build |
| 1. Research | done | Five reports in `docs/research/`; `docs/ARCHITECTURE.md` and decisions written |
| 2. Build (tracks A–D) | done | Each track's tests pass; contracts in `web/src/types.ts` honoured |
| 3. Integrate and review | done | Tracks wired; two fresh reviewer passes, findings fixed |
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
| A. Renderer | `crates/**`, `web/src/render/**` (not `api.ts`) | merged (`1a0247c`) |
| B. Ingest + store | `web/src/ingest/**`, `web/src/store/**` (not `schema.ts`), `web/src/format/**`, `web/src/test/**` | merged (`0d7c2c7`) |
| C. UI | `web/src/ui/**`, `web/src/main.tsx`, `web/index.html`, `web/public/**`, `web/src/styles/**` | merged; real services wired (`c72c9ba`) |
| D. Export + art | `web/src/export/**`, `web/src/art/**`, `web/src/net.ts`, `proxy/**` | merged |

Done after the merges: contract changes the tracks asked for (`CartView.hasImportedLabel`, `ArtApi.setHost`,
`LibraryRecord.unpairedLabels`, skip reason `unsupported-system`); the ESLint rule restricting `fetch` to
`web/src/net.ts`; the e2e guard watches the browser context (Worker requests too).

Phase 3:

- Done: track A merged; real services wired in `web/src/ui/services.ts` (`?fake` keeps the fakes); tall GB/GBC
  thumbnails no longer overflow grid rows; e2e on a synthetic SD card via OPFS (7 tests green, `e2e/app.spec.ts`);
  CI builds the wasm before `npm test`; track deviations recorded in ARCHITECTURE §4.1, §8, §10, §12; D7's
  1000 px thresholds and D14 (no `proxy/package.json`) in DECISIONS; version 0.2.0.
- Reviewer 1 (fresh, brief + diff) findings, fixed: no `Labels/` round-trip or slot-mini acceptance test (added:
  `web/src/export/roundtrip.test.ts`, `crates/cart-render/tests/export_roundtrip.rs`; no exporter defect found);
  keyboard focus fell to `<body>` when a control disabled itself during a save (Editor restores focus; shell edits
  are queued so the Finish/Shape radios stay enabled); no online e2e (added `e2e/online.spec.ts`); the
  unavailable message doubled its prefix and blamed CORS only (now one sentence naming both). Version 0.2.1.
- Reviewer 1 findings left for Phase 4: README (screenshots, proxy self-hosting); a ~140 ms main-thread task when
  500 ROMs open; GB/GBC drop shadow clipped at the image's bottom edge at default settings (fixing it moves the
  composition, so goldens change: own commit, reviewer approval).
- Reviewer 2 (fresh, brief + code + running app) findings, fixed: bulk Shape/Finish `<select>`s applied an edit to
  the whole selection on every arrow key (now button groups; while an edit runs they're `aria-disabled` and
  ignore clicks, keeping focus); the Labels/ export dialog misdescribed which labels go in the zip; focus fell to
  `<body>` after a folder opened (now the grid's first card or the empty state's button); a corrupt label PNG
  was imported and shown, though slot-mini rejects it and draws the text label (ingest now checks PNG structure
  and CRCs, skip reason `not-a-png`); a thumbnail that failed to render spun forever (now "No preview").
  Tests added for each. Version 0.2.2.
- Reviewer 2 notes for Phase 4: the browser has not been run against the real `proxy/` in front of an art host
  (only against a mocked host); CI runs `cargo test` in debug, so check its time.
- Phase 3 done. Next: Phase 4.
- Not done by C, optional (not in the brief): drag-and-drop for Replace; bulk label reset for a selection; P2
  items (undo, help).
- Phase 4 notes: the 9.2 MB wasm is compiled once per Worker (up to 4 render + export); compile the module once
  and post it to Workers if start-up is slow. `npm test` and typecheck need `npm run wasm` first (CI does this).
- Local e2e: Chromium names Unicode downloads "download" when `LANG` is unset; `playwright.config.ts` sets
  `C.UTF-8` for the browser.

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
- 2026-12-03: Track A merged (gate 1: 58 fixtures, 0 failures against slot-mini). Real services wired; e2e suite on
  a synthetic SD card green (7 tests); docs updated; version 0.2.0. Next: reviewer passes.
- 2026-12-03: Reviewer 1's findings fixed (round-trip and slot-mini acceptance tests, keyboard focus, online e2e,
  art message); e2e 10 tests green ×3, 498 unit tests; version 0.2.1. Next: reviewer 2.
- 2026-12-03: Reviewer 2's findings fixed (bulk shell buttons, Labels/ dialog text, focus after opening, corrupt
  label PNGs skipped, thumbnail failure state); e2e 10 tests green ×3, 514 unit tests; version 0.2.2. Phase 3
  done.
