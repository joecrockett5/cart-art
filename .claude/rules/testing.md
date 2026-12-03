---
paths:
  - "**/*.test.ts"
  - "**/*.spec.ts"
  - "e2e/**"
  - "crates/**/tests/**"
  - "web/src/test/**"
---

# Testing rules

- **Synthetic ROMs only.** Tests build ROMs in setup with valid headers: GBA game code at 0xAC (plus title at 0xA0,
  fixed 0x96 = 0x96 and a valid complement checksum at 0xBD); GB/GBC title at 0x134, CGB flag at 0x143 (0x80 / 0xC0),
  header checksum at 0x14D. Helpers: `web/src/test/roms.ts` (TS) and `crates/cart-render/tests/common/` (Rust).
- **Never commit** commercial ROMs, ROM dumps, or label art we have no right to. Test labels are generated (gradients,
  shapes, text drawn by the test) or come from the submodules' own licensed assets.
- No network in unit tests. e2e tests run against the built site with a network guard that fails on any request
  outside the origin or the mocked art host.
- **Golden images** (`crates/cart-render/tests/golden/*.png`):
  1. A golden test failing means output changed. Look at the diff image the test writes to `target/golden-diff/`.
  2. If the change is intended, regenerate with `UPDATE_GOLDEN=1 cargo test -p cart-render --test golden`.
  3. Commit the new PNGs in their own commit whose message says why they changed; the PR description must include
     before/after images. A reviewer must approve golden changes explicitly.
- Parity fixtures are listed in one table in the parity test; add a row rather than a new test when covering a case.
