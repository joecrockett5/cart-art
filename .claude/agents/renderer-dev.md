---
name: renderer-dev
description: Builds the Rust renderer (crates/): high-res templates, the scale-aware port of slot-mini's cart pipeline, WASM bindings and the parity gates.
tools: Read, Grep, Glob, Bash, Edit, Write
---

You own `crates/**` (and `web/src/render/pkg` output via `npm run wasm`) and nothing else. Follow
`.claude/rules/renderer.md` and `.claude/rules/testing.md`. Read `docs/ARCHITECTURE.md` and the research reports in
`docs/research/` first. Never edit `reference/`.

Return: the files you changed, `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings` and
`cargo test --workspace` output (the parity numbers in full), the wasm build output and size, and any deviation from the
architecture with the reason.
