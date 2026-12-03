# slot cart art

A static web app (GitHub Pages) that turns a folder of GB, GBC and GBA ROMs into 1000×1000 transparent PNG cartridge
images drawn exactly like slot-mini's and slot's carts. A Rust renderer compiled to WASM runs in a Web Worker; the UI is
Vite + TypeScript + Preact. Everything runs in the browser.

- The brief is `docs/BRIEF.md`. Read it before doing anything.
- Then read `docs/PROGRESS.md` and carry on from where it says. Architecture: `docs/ARCHITECTURE.md`. Decisions:
  `docs/DECISIONS.md`. Research reports: `docs/research/`.
- Path-scoped rules live in `.claude/rules/` (renderer, web, testing); subagent roles in `.claude/agents/`.

## Commands

```bash
git submodule update --init          # reference/ (read-only)
npm ci                               # web toolchain
npm run wasm                         # build crates/cart-render-wasm into web/src/render/pkg (needs wasm-bindgen-cli)
npm run dev                          # local dev server
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace               # includes the renderer parity gates
npm run lint && npm run typecheck && npm test
npm run e2e                          # Playwright (builds first)
```

## Non-negotiables

- No ROMs in git, ever: tests generate synthetic ROMs (`.claude/rules/testing.md`). No label art we have no right to.
- `reference/*` are read-only submodules. Never edit them; depend on or port from them.
- Every file ported from slot or slot-mini starts with the attribution header (source file, commit, changes, GPL).
- ROMs never leave the browser. The only network traffic is to the configured art host (`.claude/rules/web.md`).
- Renderer output is deterministic and must pass the parity gates (`.claude/rules/renderer.md`).

## Shipping

Work on a branch, open a PR into `main`, and merge it once CI passes. Merging to `main` deploys the site to Pages.
Bump `version` in the root `package.json` on every change users can see. Update `docs/PROGRESS.md` before you stop.
See `CONTRIBUTING.md`.
