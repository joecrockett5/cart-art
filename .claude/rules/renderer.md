---
paths:
  - "crates/**"
---

# Renderer rules

- **Port, don't invent.** The cart pipeline comes from `reference/slot-mini/crates/slot-mini-ui` (and slot's SVG masters
  in `reference/slot/crates/slot-ui/assets`). Where a slot-mini function is pure and compiles for
  `wasm32-unknown-unknown`, depend on it through the submodule path. Otherwise port it.
- **Attribution header** on every ported file, in slot-mini's form:
  ```
  // Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
  //   crates/slot-mini-ui/src/cart.rs
  // Changes: <what changed, e.g. parameterised by scale; no std::fs>
  // Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.
  ```
  Name the exact source file(s) and commit. When the source moves, update the commit and the change list.
- **No I/O in renderer code.** No `std::fs`, `std::env`, `std::time`, threads, or randomness in `crates/cart-render`.
  Inputs arrive as bytes; outputs leave as bytes. Build-time tools (`crates/cart-templates`) may use the filesystem.
- **Determinism.** Same inputs → byte-identical PNG. No `HashMap` iteration order in output paths, no float
  non-determinism that depends on target features (keep integer maths where slot-mini uses it; don't enable
  `fast-math`-style shortcuts). PNG encoding uses fixed settings.
- **Scale.** Every pixel constant in the port derives from slot-mini's device constants through one scale parameter,
  so that at device scale with device templates the code path is the original one.
- **Parity gates** (in `cargo test --workspace`, run in CI):
  1. Device scale + device templates ⇒ pixel-identical to slot-mini's `cart_face_with` for the fixture set (every
     system, shape and finish; imported label, text label, header default).
  2. 1000 px output downscaled to device size ⇒ within the tolerance recorded in `docs/DECISIONS.md`
     (mean ΔE and max per-channel diff are printed by the test).
  3. Golden 1000 px PNGs in `crates/cart-render/tests/golden/`. Changing them follows `.claude/rules/testing.md`.
- Keep `cargo fmt` and `cargo clippy -D warnings` clean. Don't add dependencies that pull in `std::fs` or threads
  into the wasm build.
