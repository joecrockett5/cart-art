# Decisions

Dated, ADR-style. Newest last. The brief's §4 decisions are fixed and are not repeated here unless refined.

## 2026-12-03 — D1. Stack

- **Context:** Brief §4.7 leaves the stack to the lead, "keeping it lean".
- **Decision:** Vite 8, TypeScript 6 (`strict`), Preact 10 (no router, no state library: signals-free hooks and a small
  store module), Vitest 5 with jsdom and fake-indexeddb, Playwright 1.63 (Chromium), ESLint 10 + typescript-eslint +
  Prettier, npm. Rust 1.97 with `wasm-bindgen` 0.2.130 and `wasm-bindgen-cli` (no wasm-pack: one less tool; the
  script `scripts/build-wasm.sh` checks the CLI matches the crate). GitHub Actions with actions pinned by SHA.
- **Why:** Preact is ~4 kB and its API is React's, which every contributor knows. TS 6 because typescript-eslint
  does not support TS 7 yet. Playwright 1.63 matches the browser build available in our dev containers.

## 2026-12-03 — D2. Cart Studio is a third reference submodule

- **Context:** Brief §2 says to add Cart Studio's source if it is public.
- **Decision:** `slot-cfw/cart-studio-web` is public and GPL-3.0; it is `reference/cart-studio-web` at `2ea681d`.
  It is a UX reference; any code ported from it follows the same attribution rule.

## 2026-12-03 — D3. slot-mini's renderer is ported, not depended on, for wasm

- **Context:** Brief §5.6 says to depend on slot-mini functions through the submodule when they are pure and compile
  for `wasm32-unknown-unknown`.
- **Finding:** `cargo build -p slot-mini-ui --target wasm32-unknown-unknown` (slot-mini `57fa101`) fails in
  `slot-mini-store` (`libc::time`, `libc::tm` are not available on wasm32). `slot-mini-ui` depends on
  `slot-mini-store`, so nothing in `slot-mini-ui` can be a wasm dependency.
- **Decision:** port the cart pipeline into `crates/cart-render` with attribution headers. slot-mini's crates are
  still used natively as **dev-dependencies** through the submodule path, so the parity gates call the real
  `cart_face_with` and the round-trip test uses the real `cart_shell` parser.

## 2026-12-03 — D4. Later: writing straight to the SD card

Writing `Labels/` directly to the card through the File System Access API (`showDirectoryPicker` with
`readwrite`) is a possible later addition (brief §9). Not built; the `Labels/` zip is the write-back path.

## 2026-12-03 — D5. High-resolution shells: crisp vector masks + resampled painted art (provisional)

- **Context:** Brief §5.6 assumes slot's SVGs are the masters of every device template. Research
  (`docs/research/02-vector-masters.md` §0, §4.3) found, and the lead confirmed in
  `reference/slot/crates/slot-ui/examples/raster_templates.rs:109-121` and `src/cart.rs:477-517`, that only the
  silhouette masks (`gba_cart`, `gb_cart`, `gbc_cart`) and the socket come from SVG. The plastic shells, the interiors,
  the boards and the chips are hand-painted rasters at device size (embossed lettering, grain), and no
  higher-resolution master exists in any of the three reference repos.
- **Options:** (A) the artist's source files — needs the maintainer to ask; (B) vector masks rasterised at 3× for a
  crisp silhouette, multiplied by the painted art resampled to 3× with a pinned, deterministic Lanczos-3 in Rust;
  (C) procedural shells (poor fidelity: mean |Δ| 11–15 levels, different lettering); (D) redraw as vectors (large).
- **Decision:** **B, provisionally, as an explicit exception to §5.6's "no upscaling".** The silhouette is crisp vector
  output; only the low-frequency plastic shading, lettering and grain inside it are resampled. Measured round-trip to
  device size: RGB mean 0.4–0.6, p99 ≤ 4.1 levels. Templates are generated at build time by `crates/cart-templates`
  (never committed). The renderer consumes a *template set* (masks + painted layers + label boxes at a scale k), so
  a higher-resolution painted set from (A) or (D) replaces B without touching the composition.
- **Scale:** k = 3 (GBA 1080×636, GB/GBC 936×1011): the smallest integer scale that puts every longer side ≥ 1000 px
  and keeps slot-mini's integer constants exact.
- **Open for the maintainer:** ask slot's artist for source files (A), or commission (D). Until then the lettering at
  1000 px is softer than vector art would be.
