# Progress

A fresh session must be able to resume from this file alone. Read `docs/BRIEF.md` first.

Branch: `claude/vigilant-carson-whiop5`. Remote `main` did not exist at the start; the first PR creates it.

## Phases

| Phase | Status | Exit criterion |
|---|---|---|
| 0. Bootstrap | in progress | Skeleton, submodules, §6 files; CI green on an empty build |
| 1. Research | not started | Five reports in `docs/research/`; `docs/ARCHITECTURE.md` and decisions written |
| 2. Build (tracks A–D) | not started | Each track's tests pass; contracts in `web/src/types.ts` honoured |
| 3. Integrate and review | not started | Tracks wired; two fresh reviewer passes, findings fixed |
| 4. Polish and ship | not started | 1000-ROM perf, a11y, empty/error states, README screenshots; PR merged; Pages live |

## State

- Submodules: `reference/slot-mini` @ `57fa101`, `reference/slot` @ `07c4a33`,
  `reference/cart-studio-web` @ `2ea681d` (see `docs/DECISIONS.md` D2).
- Toolchain notes: `wasm-bindgen-cli` 0.2.130 must be installed (`cargo install wasm-bindgen-cli --version 0.2.130
  --locked`). Playwright is pinned to 1.63.0.

## Log

- 2026-12-03: Phase 0 started. Repo skeleton, guidelines, CI and Pages workflows written.
