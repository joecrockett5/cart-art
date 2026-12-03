# Third-party code, fonts and images

Everything bundled into the site or the repository that we did not write. Each entry names its source, licence and
the file in `licenses/` that carries the licence text. Update this file whenever a bundled asset is added.

| What | Where in this repo | Source | Licence | Licence file |
|---|---|---|---|---|
| Reference projects (submodules, not bundled) | `reference/slot`, `reference/slot-mini`, `reference/cart-studio-web` | github.com/BrandonKowalski/slot, github.com/joecrockett5/slot-mini, github.com/slot-cfw/cart-studio-web | GPL-3.0-or-later | `licenses/GPL-3.0.txt` |
| Ported code (`web/src/format/cartShell.ts`; `crates/cart-render`, `crates/cart-templates` as they land) | see each file's header | slot-mini `57fa101`, slot `07c4a33` | GPL-3.0-or-later | `licenses/GPL-3.0.txt` |
| Cart templates (device PNGs, SVG masters, painted shells, interiors, boards), bundled into the WASM at build time | generated from `reference/` | slot / slot-mini assets, art credited to MarkusMaribu | GPL-3.0-or-later (no separate art licence stated, 01 §6.3) | `licenses/GPL-3.0.txt` |
| Label font (Open Sans Bold, `label.ttf`), bundled into the WASM | from `reference/slot-mini` | slot / slot-mini | SIL OFL 1.1 | `licenses/OFL-1.1.txt` (added with the renderer) |

"Game Boy", "Game Boy Color", "Game Boy Advance" and "Nintendo" are trademarks of Nintendo, which is not affiliated
with this project. The shell art carries that lettering because the device's does.

Entries for ported code, the cart SVG masters and generated templates, and the label font are added as they land
(Phase 2).
