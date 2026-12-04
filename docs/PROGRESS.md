# Progress

A fresh session must be able to resume from this file alone. Read `docs/BRIEF.md` first.

Branch: `claude/vigilant-carson-whiop5`. `main` was created by the maintainer at the bootstrap commit; PR #1
merged everything into it.

## Phases

| Phase | Status | Exit criterion |
|---|---|---|
| 0. Bootstrap | done | Skeleton, submodules, §6 files; CI green on an empty build |
| 1. Research | done | Five reports in `docs/research/`; `docs/ARCHITECTURE.md` and decisions written |
| 2. Build (tracks A–D) | done | Each track's tests pass; contracts in `web/src/types.ts` honoured |
| 3. Integrate and review | done | Tracks wired; two fresh reviewer passes, findings fixed |
| 4. Polish and ship | done | 1000-ROM perf, a11y, empty/error states, README screenshots; PR merged; Pages live |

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
  500 ROMs open; GB/GBC drop shadow clipped at the image's bottom edge at default settings (all fixed in Phase 4).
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

## Phase 4

Four tracks, each in its own worktree, merged by the lead:

- **X. Proxy:** `proxy/` sends `Vary: Origin`, normalises `ALLOWED_ORIGINS`, returns 504 when the upstream stalls;
  a Node entry point (`proxy/src/node.ts`, in-memory cache) for non-Cloudflare hosts; `e2e/proxy.spec.ts` runs the
  built site against the real proxy in front of a mocked art host. README and `proxy/README.md` cover self-hosting.
- **S. Shadow:** the drop shadow fades to zero within `round(σ)` px of each image edge instead of being clipped
  (D9 addendum). Six goldens regenerated in their own commit (`9e27def`); a fresh reviewer approved all six with
  before/after images. The cart's position doesn't move.
- **P. Performance:** WASM compiled once and the Module shared with the other Workers; no forced layout on open;
  CRC batches of 256 or 500 ms; `e2e/perf.spec.ts` on 1000 synthetic ROMs (limits 8 s to grid, 15 s to
  thumbnails, 100 ms per long task). Measured 0.65–1.4 s to the grid, 0.8–1.9 s to thumbnails, no long task in most
  runs (ARCHITECTURE §11).
- **A. Accessibility and states:** axe-core audit of every screen and dialog in light and dark
  (`e2e/a11y.spec.ts`); error and empty states worded in `web/src/ui/errors.ts` (`e2e/states.spec.ts`); lead
  follow-ups: the Edit button's accessible name contains its visible word, facts lookups retry after a failure,
  a full disk stops a label import and says so.
- README with screenshots (synthetic card). Version 0.3.0. Checks on the merged tree: lint and typecheck clean,
  545 unit tests, 33 e2e tests, `cargo test --workspace` green (debug, ~2.5 min locally).
- Shipped: PR joecrockett5/cart-art#1 merged into `main` (`ca639fd`) with CI green; the Pages deploy (run
  47226005823) succeeded and <https://joecrockett5.github.io/cart-art/> loads with no console errors.
- Watch on CI: the perf spec's 100 ms long-task limit (GC pauses).

## Open items for the maintainer (brief §10)

All answered on 2026-12-04:

- **Shell art (D5):** the resampled hybrid is accepted as it is.
- **Art service (D10):** online labels stay off on the public site; users self-host `proxy/` if they want them.
- **Repo and Pages URL:** `joecrockett5/cart-art`, Pages from `main` at <https://joecrockett5.github.io/cart-art/>.
- **Shadow (D9):** the edge fade stays as it is.
- **Incognito (D16):** checked, and it was a real crash: stock Chromium dies reading a folder handle back off the
  record. Handles now have their own store (DB v2) that only "Reopen" reads, and a window that looks private
  doesn't store one, so "Reopen" isn't offered there. `e2e/private.spec.ts` guards both.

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
- 2026-12-03: Phase 4 tracks X, S, P and A merged; goldens approved; README with screenshots; version 0.3.0.
- 2026-12-03: PR #1 merged; Pages deployed. Phase 4 done. Remaining: the maintainer items above.
- 2026-12-04: Maintainer items answered (D5, D9, D10 confirmed). Output sizes added (D15): 1000, 800, 600, 512,
  400, 300, 256, 200 px for PNGs, zips and the preview. 1000 px output is byte-identical. D16: the Incognito check
  found a browser crash on reading a stored folder handle off the record; handles moved to their own store
  (IndexedDB v2, migrated) and private windows don't offer "Reopen". Dialogs now catch an Escape pressed straight
  after they open (an e2e flake). Version 0.4.0.
- 2026-12-04: D17, from a maintainer report. In Firefox (Zen) on macOS, choosing an SD card's root did nothing:
  Firefox's folder upload gives no files when a folder such as `.Spotlight-V100` can't be read. Fixes:
  - folders can be dragged onto the page, and only the folders the scan needs are read;
  - an empty pick now explains what happened;
  - opening `Roms/` on its own shows that the card's labels and shells weren't read.
  Version 0.5.0.
- 2026-12-04: D18, a maintainer request: a background colour setting (hex, with a picker and a Transparent
  button) fills PNGs, zips and the preview in place of transparency. Transparent stays the default, so the
  goldens are unchanged. Version 0.6.0.
