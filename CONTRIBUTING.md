# Contributing

Thanks for helping. This project is GPL-3.0-or-later; by contributing you agree your work is released under it.

## Setup

```bash
git clone --recurse-submodules https://github.com/joecrockett5/cart-art
cd cart-art
rustup show                                   # installs the toolchain in rust-toolchain.toml
cargo install wasm-bindgen-cli --version "$(grep -m1 '^wasm-bindgen = ' Cargo.toml | sed -E 's/.*"=?([0-9.]+)".*/\1/')" --locked
npm ci
npm run wasm && npm run dev
```

## Before you open a PR

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm run lint && npm run typecheck && npm test && npm run e2e
```

## Rules

- `reference/` holds read-only submodules (slot, slot-mini, cart-studio-web). Never edit them.
- Files ported from those projects keep an attribution header naming the source file, commit and changes
  (`.claude/rules/renderer.md`).
- Never commit ROMs or label art you don't have the right to distribute. Tests generate synthetic ROMs
  (`.claude/rules/testing.md`).
- ROMs never leave the browser. The only network requests allowed are to the configured art host.
- New bundled fonts or images are recorded in `docs/THIRD-PARTY.md` with their licence text in `licenses/`.
- Golden images change only in their own commit, with before/after images in the PR.
- Record design decisions as dated entries in `docs/DECISIONS.md`.

## Shipping

Work on a branch, open a PR into `main`, and merge it once CI passes. Merging deploys the site to GitHub Pages. Bump
`version` in `package.json` for every change users can see.
