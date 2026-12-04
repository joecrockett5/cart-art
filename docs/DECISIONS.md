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

## 2026-12-03 — D5. High-resolution shells: crisp vector masks + resampled painted art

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
- **Accepted (2026-12-04):** the maintainer accepted B as it is, so it is no longer provisional and nothing is
  pending. The lettering at 1000 px stays softer than vector art would be. A higher-resolution painted set from (A)
  or (D) can still replace it later without touching the composition.

## 2026-12-03 — D6. Labels: the stored bytes are canonical; bakes use the exact well aspect

- **Context:** the `Labels/` format has no crop metadata, the device cover-fits every label again, and the
  references disagree on sizes: slot-mini's own labels are 1280×661 / 1024×901, slot's docs say 1024×914, Cart Studio
  bakes 1280×659 / 1024×914 (05 §4.1). The device's label cache drops alpha (01, 03 §5.2).
- **Decision:**
  - A label that the user crops or uploads is baked to **1280×659 (GBA) / 1024×914 (GB/GBC)**, the exact well
    aspect, so the device's own cover-fit is a no-op. The bake is opaque (alpha flattened onto black as
    `Label::full` does), RGB, with no `eXIf` or `tEXt` chunk.
  - Untouched imported labels and online labels keep their bytes (online labels are made by the ported
    `Label::full`, so they are 1280×661 / 1024×901 like slot-mini's).
  - The app renders exactly the bytes it stores and exports, so a re-import reproduces every cart.
  - A label with alpha that is imported and untouched renders with its alpha, as `cart_face_with` does on first
    paint; exported bakes are opaque so first paint and cached paint agree on the device.
- **Why:** byte-exact round trip without re-encoding; no second crop on the device; matches Cart Studio.

## 2026-12-03 — D7. Gate 2 metric and tolerance

- **Metric:** for each gate-1 fixture, the k = 3 face (clear carts flattened) box-downscaled by 3 is compared with
  the k = 1 face, over pixels where either alpha > 0, colours composited over mid-grey (128). Pass: mean CIEDE2000
  < 2.0 and mean |Δα| < 2. Max per-channel difference and p99 are printed by the test and recorded in
  `docs/PROGRESS.md` when they change. A second check runs the real 1000 px output path (fill 90%, no shadow),
  crops the cart's bounding box and box-downscales it to device size. Its thresholds, set from the first
  measurement (worst mean ΔE 0.901 on `label_tall_alpha`, worst mean |Δα| 0.535 on GBC rounded, about 1.7×
  headroom): mean CIEDE2000 < 1.5 and mean |Δα| < 1.0 (`crates/cart-render/tests/scale.rs`).
- **Starting evidence:** D5's resampled shells measure RGB mean 0.4–0.6 levels, p99 ≤ 4.1 (02 §4.3).

## 2026-12-03 — D8. Text labels: layout at device scale, drawn at k

- **Context:** `fit_box` shrinks in 1 px steps and rounds tracking to whole pixels, so fitting at k can choose
  different line breaks from the device (01 §5.2).
- **Decision:** choose size, lines and tracking at device scale, then draw the glyphs at `k × size` with
  `k × tracking`. The text at 1000 px is the device's layout, scaled.

## 2026-12-03 — D9. Composition and drop shadow (new; nothing in slot-mini to match)

- **Fit:** fit size `F = round(fillPercent / 100 × (1000 − 2 × paddingPx))`. The cart's longer side becomes F by
  one premultiplied box downscale from the k = 3 face (never an upscale: k = 3 gives 1080 and 1011 px). Centred:
  `x = floor((1000 − w) / 2)`, the same for y. The shadow does not move the cart.
- **Shadow:** the placed cart's alpha, offset down by `round(0.012 × F)` px, blurred by three integer box blurs
  approximating a Gaussian of σ = `0.02 × F`, coloured black, scaled by `shadowStrength / 100`, under the cart.
  `cart_shadow` in slot-mini is not this: it is the mask filled black (01 §2.10).
- **Defaults:** fill 90%, padding 0, shadow on, strength 40.
- **Edge fade (added 2026-12-03, Phase 4):** at fill 90 and padding 0 a portrait GB/GBC cart has 50 px above and
  below it, but the shadow reaches 11 px (offset) + 52 px (blur) below the cart, so its tail was cut off at row 999.
  Within `round(σ)` px of each canvas edge (18 px at F = 900) the shadow's alpha now ramps linearly to zero per axis,
  in integer maths; the outermost pixels never hold shadow. The cart's size, position and colour don't change (at
  fill 100 a translucent shell's composite alpha can drop by 1 where it lies over the faded shadow), and
  device-scale output (gate 1) never reaches `compose`. Rejected: shrinking F to leave room (breaks "longer side =
  fill %", resizes the cart when the shadow is toggled, impossible at fill 100); a smaller σ or offset for portrait
  carts (GB and GBA shadows would differ). At fill 100 the cart itself touches the edges, as the user chose.
  Known trade-off (golden reviewer, Phase 4): at high fill and high strength (e.g. a portrait cart at fill 95–97,
  strength 100) the shadow is still at alpha 130–180 where the fade starts, so the last ~20 px read as a steeper
  vignette rather than a natural tail. Nothing is clipped; at the defaults the falloff is smooth. The maintainer
  accepted this trade-off on 2026-12-04; the fade stays as it is.

## 2026-12-03 — D10. Online labels are off until a host is configured

- **Context:** `art.slot-cfw.fyi` sends CORS headers only to `studio.slot-cfw.fyi` (04 §3), so a browser on our
  origin cannot read it; the label images' licence is unknown (04 §6.8); slot-mini's first brief kept the service
  off "until its author approves third-party use".
- **Decision:** the art host setting defaults to the build-time `VITE_ART_HOST`, which is unset, so online labels
  are off and the UI explains how to set a host. `proxy/` is documented for self-hosting. Fetches happen only on
  explicit actions. The maintainer can set `VITE_ART_HOST` in `pages.yml` once a proxy is hosted.
- **Confirmed (2026-12-04):** the maintainer chose to leave online labels off on the public site. Nobody asks slot's
  maintainer for CORS access, and there is no public proxy. Users who want online labels host `proxy/` themselves
  and enter its URL in Settings.

## 2026-12-03 — D11. Platform comes from the folder; plain folders use the extension

- Onion (`Roms/<SYS>/`) and slot (`Games/<SYS>/`) layouts take the platform from the folder, as slot-mini does,
  because it decides `Labels/<SYS>/`. A plain folder maps `.gba`/`.gb`/`.gbc` to GBA/GB/GBC. The CGB flag never
  decides the platform, only the default shell (03 §1.3). `dmg` and `bin` are accepted inside platform folders, as
  slot-mini lists them.

## 2026-12-03 — D12. Thumbnails use the device templates

- Grid thumbnails render at k = 1 with slot-mini's own 360/312 px templates: they are exactly what the device draws
  (gate 1), and cheap. The editor preview shows the real 1000 px PNG.

## 2026-12-03 — D13. Shell edits are shared by NFC stem

- `cart_shell.txt` is keyed by stem alone, so carts with the same NFC stem on different systems share one shell
  choice. Edits are stored per key, and the editor says when a choice applies to more than one cart.

## 2026-12-03 — D14. `proxy/` has no `package.json`

- The proxy's code is type-checked and tested with the web app (root `tsconfig`, Vitest). Deploying it needs
  `wrangler`, which `proxy/README.md` runs through `npx wrangler …`. Adding it as a devDependency would put a large
  tree in the lockfile that CI and the site never use, so there is none. Revisit if the proxy grows dependencies.

## 2026-12-04 — D15. Output sizes

- **Context:** the maintainer asked for smaller images as well as 1000 px, either as a slider or as fixed sizes.
- **Decision:** a **Size** setting with fixed square sizes **1000, 800, 600, 512, 400, 300, 256, 200** px
  (`OUTPUT_SIZES` in `web/src/types.ts`; default 1000). Fixed sizes rather than a slider: frontends ask for
  particular sizes, and a short list is easier to choose from and to test. Any other value, whether stored or sent,
  snaps to the nearest listed size (`outputSize`). The renderer accepts any S from 64 to 1000 (`Compose::size`,
  clamped).
- **Drawn directly at S:** the face is box-downscaled once from k = 3 to `F = round(fill/100 × (S − 2p))`. This is
  never an upscale, and there is no second resample of the 1000 px image. The shadow's offset and σ follow F, as in
  D9, so they scale too. Padding is entered as **px at 1000** and drawn as `p = round(padding × S / 1000)`, so a
  setting looks the same at every size. At S = 1000 every formula is unchanged, so the 1000 px output, the goldens
  and the gates are byte-identical.
- **Scope:** single PNGs, the carts zip and the editor preview. The `Labels/` export (device labels) is unchanged.
  Thumbnails stay at device scale (D12).
- **Storage:** `sizePx` is a new field of the `settings` record. The record is read merged over
  `DEFAULT_SETTINGS`, so older records come back at 1000 px. This adds a field without changing any store or key,
  so the IndexedDB version stays at 1 and there is no migration step.
- **Check:** `smaller_sizes_match_the_1000px_image_boxed_down` (`crates/cart-render/tests/scale.rs`) renders every
  smaller size and compares each cart's fitted rectangle with the 1000 px rectangle box-resized to the same size.
  The rectangles are compared rather than the whole canvas because centring at S and at 1000 differ by up to half
  a pixel. The first measurement gave worst mean CIEDE2000 0.418 and worst mean |Δα| 0.110. The thresholds are set
  at 0.75 and 0.2, about 1.8× headroom.

## 2026-12-04 — D16. "Reopen" in a private window

- **Question:** e2e tests run in persistent profiles because Playwright's Chromium crashed reading a stored OPFS
  directory handle off the record. Would an Incognito window crash too?
- **Finding:** yes, in stock Chromium builds. Chrome for Testing 153, the headless shell and the full build alike,
  dies (SIGTRAP, the whole browser) when an off-the-record profile *reads* any `FileSystemDirectoryHandle` back
  from IndexedDB: an OPFS handle, or a real folder on disk (dropped through CDP, since `showDirectoryPicker` can't
  be driven headless). Writing the handle and a `postMessage` of it are fine. The app read the library record, which
  held the handle, on every library load, so a private window could crash the first time it opened a folder. (An
  earlier check found full Chromium safe; that was a locally patched build, and CI's stock build crashed.)
- **Decision (maintainer: hide Reopen in private windows), two layers:**
  1. IndexedDB v2 keeps handles in their own `handles` store; the library record only says `hasHandle`. Only
     "Reopen" reads a handle, so loading a library never can crash. v1 records are migrated.
  2. When the window looks private, opening a folder doesn't store its handle, so "Reopen" isn't offered and the
     user picks the folder again. Browsers hide private mode, so this is a heuristic (`web/src/ingest/privacy.ts`,
     as in the detectIncognito library): Chromium gives an off-the-record profile a quota tied to memory (3 GiB on a
     16 GB machine) and a normal profile a fixed 10 GiB, so a quota under twice the JS heap limit reads as private.
     A normal window taken for private only loses "Reopen"; a private one taken for normal crashes only if the user
     clicks "Reopen" in that same private session.
- **Tests:** `e2e/private.spec.ts` runs off the record in Playwright's stock browser, with the quota stubbed:
  looking private, the card opens and after a reload "Reopen" isn't offered; looking normal, the reload loads the
  start screen with "Reopen" shown (it isn't clicked: that crashes this browser, as checked by hand). Unit tests
  cover the heuristic, the `remember` flag and the v1 → v2 migration.

## 2026-12-04 — D17. Whole SD cards in Firefox and Safari: drag and drop

- **Report (maintainer, Zen, a Firefox build, on macOS):** choosing `Roms/` worked but didn't read the card's
  labels or shells. Choosing the card's root showed nothing at all: no error, and the start screen stayed.
- **Cause:** Firefox has no `showDirectoryPicker`, so the app uses `<input webkitdirectory>`. Firefox lists the
  whole tree before handing anything over (`GetFilesHelper::ExploreDirectory`). If any folder in the tree can't be
  read, the walk stops there. macOS puts unreadable hidden folders on a card: `.Spotlight-V100`, `.Trashes` and
  `.fseventsd`. The input still fires `change`, but with no files (or only those listed before the failure), and
  the app ignored an empty pick. `Roms/` alone has no such folders, which is why it worked. `Labels/` and
  `App/slot-mini/` sit beside `Roms/`, so opening `Roms/` can't import them. Chrome's picker is not affected: its
  blocklist doesn't cover removable volumes.
- **Decision:**
  1. **Drag and drop.** A folder dragged onto the page is read through `webkitGetAsEntry()` (every browser), one
     folder at a time, and only the folders the scan needs. Unreadable folders the scan never lists don't matter.
     Entries can't be sent to a Worker, so the main thread lists what the scan reads (`listForScan`: folder
     listings only, no file bytes) and sends the Worker a `Listing` of paths and `File`s. The Worker then scans the
     listing the same way. In Chromium, a single dropped folder is opened from its handle
     (`getAsFileSystemHandle`) instead, so "Reopen" works for it as for the picker.
  2. **An empty pick is an error,** and the error says to drag the card in.
  3. **Opening `Roms/` (or `Games/`) itself shows a notice** that the card's labels and shells weren't read
     (`ScanResult.romsFolder`, passed in the `ready` event; nothing is stored).
- **Not fixed:** a pick that Firefox cut short part-way can't be told apart from a whole one. It still opens, with
  some files missing.
- **Tests:** unit tests use fake entries in which some folders fail to list (`entryOf` in `web/src/test/fs.ts`). A
  dropped card with `.Spotlight-V100`, `.Trashes` and `.fseventsd` scans the same as the card itself. The App tests
  cover a drop, the empty pick and the notice. Playwright can't make a folder drop, so there is no e2e test.

## 2026-12-04 — D18. Background colour

- **Request (maintainer):** a setting for a background colour in place of the transparency, given in hex.
- **Decision:** `Settings.background` holds `''` (transparent, the default) or `#rrggbb` in lower case. The
  Settings dialog has a hex field, a colour picker and a **Transparent** button. The field takes `rgb` or `rrggbb`,
  with or without `#`, in any case (`backgroundColour` in `web/src/types.ts`). Anything else is an inline error,
  and nothing is saved.
- **Renderer:** `Compose.background: Option<[u8; 3]>`. After the shadow and the cart are placed, the canvas is
  drawn with `draw_over` onto an opaque fill of that colour. So the result is exactly the transparent output
  composited over the colour, and every pixel is opaque. The PNG stays RGBA (colour type 6), so the encoder and
  everything that reads the PNGs are unchanged. With no colour set, the code path is the same as before, so the
  goldens and parity gates don't change. The wasm `settings_of` rejects a malformed colour; the app never sends
  one, since `engine.ts` normalises it first.
- **Scope:** PNG downloads, zips and the preview. Not grid thumbnails, which are device-scale faces (D12), and not
  the `Labels/` export, which holds label art.
- **Storage:** a new field of the `settings` record, read merged over `DEFAULT_SETTINGS` as in D15. Older records
  come back transparent, and a stored value that isn't a colour reads as transparent. The IndexedDB version is
  unchanged.
- **Tests:** a Rust unit test checks the fill equals the transparent output drawn over the colour; another checks
  the wasm settings parsing. TS unit tests cover `backgroundColour`, the store read and the engine's PNG pixels.
  An e2e test sets a colour, checks the downloaded PNG's pixels, then clears it and checks it's remembered.

