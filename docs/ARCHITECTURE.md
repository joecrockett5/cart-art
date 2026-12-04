# Architecture

How slot cart art is put together. Read `docs/BRIEF.md` first; decisions and their reasons are in
`docs/DECISIONS.md`, the evidence in `docs/research/01`–`05`. Citations like `01 §5.3` point into those reports.

## 1. Overview

Everything runs in the browser. ROM bytes never leave it; the only network traffic is the optional art host.

```
 <input webkitdirectory> / FSA handle / dropped folder (listed first, D17)
        │ File objects
        ▼
 ┌──────────────┐ writes ┌────────────┐ reads ┌──────────────────────┐ RenderApi ┌──────────────────────┐
 │ ingest worker│───────▶│ IndexedDB  │◀─────▶│ UI (main thread,     │──────────▶│ render worker pool    │
 │ list, header,│        │ (store/)   │       │ Preact)              │◀──────────│ (WASM cart-render)    │
 │ SD import,CRC│        └────────────┘       └──────────────────────┘   RGBA/PNG └──────────────────────┘
 └──────────────┘              ▲                 │ ExportApi    │ ArtApi
                               │                 ▼              ▼
                               │        ┌────────────────┐ ┌──────────────┐  CRC-keyed GETs   ┌──────────┐
                               └────────│ export worker  │ │ art client   │──────────────────▶│ art host │
                                        │ (WASM + zip)   │ │ (net.ts only)│   (proxy/ or     │ / proxy  │
                                        └────────────────┘ └──────────────┘    direct)        └──────────┘
```

- **Renderer**: Rust (`crates/cart-render`), a scale-parameterised port of slot-mini's cart pipeline, compiled to WASM
  (`crates/cart-render-wasm`) and run in Workers. Thumbnails render at device scale with the device's own templates
  (exactly what slot-mini draws); the 1000 px output renders at k = 3 from build-time templates.
- **Ingest**: one Worker lists the folder, reads headers with `File.slice`, imports `Labels/` and both
  `cart_shell.txt` files, writes the library to IndexedDB, then computes CRC32s in the background.
- **Store**: IndexedDB (`web/src/store/schema.ts`), plus a main-thread `StoreApi` that derives `CartView`s.
- **UI**: Preact, against the interfaces in `web/src/services.ts` and `web/src/render/api.ts`.
- **Export**: a Worker that renders and streams zips; the `Labels/` zip writes back slot-mini's format.
- **Online labels**: a client for slot's art protocol, going through `web/src/net.ts`, and an optional Cloudflare
  Worker proxy in `proxy/`.

## 2. Directories and owners

Phase 2 tracks own disjoint directories (brief §7). Files marked *lead* are shared contracts: tracks import them and
ask for changes in their hand-back instead of editing them.

| Path | Owner | What |
|---|---|---|
| `crates/**`, `Cargo.toml`, `Cargo.lock`, `scripts/build-wasm.sh` | A | Templates, the port, WASM bindings, parity gates |
| `web/src/render/**` except `api.ts` | A | Worker pool implementing `RenderApi`, `engine.ts` (`RenderEngine`) |
| `web/src/ingest/**`, `web/src/store/**` except `schema.ts`, `web/src/format/**`, `web/src/test/**` | B | Folder loading, headers, SD import, CRC, store |
| `web/src/ui/**`, `web/src/main.tsx`, `web/index.html`, `web/public/**`, `web/src/styles/**` | C | Grid, selection, editor, preview, settings |
| `web/src/export/**`, `web/src/art/**`, `web/src/net.ts`, `proxy/**` | D | Zips, write-back, art client, proxy |
| `web/src/types.ts`, `web/src/services.ts`, `web/src/render/api.ts`, `web/src/store/schema.ts` | lead | Contracts |
| `package.json`, lockfile, root configs, `.github/`, `e2e/`, `docs/` | lead | Tracks request dependencies in the hand-back |

`web/src/format/cartShell.ts` and `crc32.ts` were written by the lead before Phase 2 (the port in 03 §4.9) and are
then B's; D imports them with the signatures as they are.

## 3. Shared contracts

- `web/src/types.ts`: `System`, `Outline`, `Shape`, `Finish`, `ShellChoice`, `RomInfo`, `Crop`, `LabelState`,
  `ShellEdit`, `CartView`, `Settings`, `LABEL_EXPORT_SIZE`.
- `web/src/render/api.ts`: `RenderApi` (async, Worker pool), `RenderEngine` (sync, inside a Worker), `CartSpec`.
- `web/src/services.ts`: `StoreApi`, `IngestApi`, `ExportApi`, `ArtApi`, and `Services`, the object the UI is
  given. The composition root (`web/src/main.tsx`) builds it; until Phase 3 track C uses fakes from
  `web/src/ui/dev/`.
- `web/src/store/schema.ts`: the database (§7).

### 3.1 Cart identity

- **Stem**: the file name without its last extension, exact code points (03 §3).
- **Key**: `stem.normalize('NFC')`. Shell choices are keyed by key alone and shared across systems, like
  `cart_shell.txt` (`Tetris.gb` and `Tetris.gba` share one line). The editor says so when a key is shared.
- **Cart id**: `${system}/${key}`. Labels are per cart.
- **Label pairing with an imported `Labels/`** is the device's: `${system}/${(stem + '.png').toLowerCase()}`, exact
  code points, not NFC (03 §3). An NFD label does not pair with an NFC ROM, as on the device; ingest reports it.
- `keyOk(stem)` false (leading or trailing space, starts with `#`, `;` or `[`, contains `=`): shell editing is
  disabled with an explanation; labels still work.

## 4. Ingest (track B)

### 4.1 Layout and platform

| Layout | Detected by | Platform | Walk |
|---|---|---|---|
| Onion SD root | `Roms/{GBA,GB,GBC}/` | the folder | the folder plus one level of subfolders, skipping `Imgs`, `Images`, `media` (03 §1.1) |
| slot card | `Games/{GBA,GB,GBC}/` | the folder | flat; `GBAV` is listed as skipped |
| Plain folder | neither | `.gba` → GBA, `.gb` → GB, `.gbc` → GBC | recursive |

- Folder names match case-insensitively. Accepted extensions under a platform folder are slot-mini's
  (`gba`, `bin` / `gb`, `gbc`, `dmg`, `bin`); `zip` and `7z` are listed as skipped, "zipped ROMs aren't supported yet".
- Dotfiles (and macOS `._` files) are skipped silently.
- Never infer GB vs GBC from the CGB flag: the flag chooses the shell, the folder chooses the platform (03 §1.3).
- Two files with the same cart id (system + NFC stem): the first in sorted path order wins; the other is skipped as
  `duplicate`.
- Choosing `Roms/` or `Games/` itself (not the card root) works too: its `GBA`/`GB`/`GBC` children are platform
  folders. Files that are neither ROMs nor skipped archives are ignored silently, not listed.
- `GBAV` and other platform folders the app can't draw are listed as skipped, `unsupported-system`. Label PNGs in
  `Labels/<SYS>/` that match no ROM are kept and counted in the library record (`unpairedLabels`), and the UI
  lists them.
- An SD card is detected by a `Labels/` folder at the root. Its `Labels/{GBA,GB,GBC}/*.png` (non-dotfiles) go to the
  `blobs` and `importedLabels` stores; `Labels/cart_shell.txt` and `App/slot-mini/data/cart_shell.txt` are kept as
  raw text in the library record. An undecodable user file disables shell import and export (03 §4.2).
- A label file that isn't a well-formed PNG (signature, IHDR first and valid, every chunk's CRC, an IDAT, an IEND:
  `web/src/format/png.ts`) is not imported and is listed as skipped, `not-a-png`. slot-mini's decoder rejects such
  files and draws the text label, so importing them would show a label the device never shows.

### 4.2 Headers and CRC

- Read the first `min(size, 0x150)` bytes with `File.slice`. Keep them in `RomInfo.header`; the renderer is the
  single source of truth for class, code and default shell (`RenderApi.headerFacts`). Ingest parses title, game
  code and CGB flag only for display, filter and sort, and flags `headerWarning` (GBA `header_clean`, GB header
  checksum) without rejecting anything.
- CRC32 (`web/src/format/crc32.ts`) streams each file in 1 MiB `File.slice` chunks after the library is `ready`,
  cached in `crcs` by `${path}|${size}|${lastModified}`. `crcOf` moves one ROM to the front. The grid never waits
  for CRCs.

### 4.3 Sources

`web/src/ingest/source.ts` gives the scan one read-only tree (`SourceDir`) over each way a folder arrives:

| Source | From | Read |
|---|---|---|
| `dirFromFiles` | `<input webkitdirectory>` (Firefox and Safari, or the "folder upload" link) | in the Worker |
| `dirFromHandle` | `showDirectoryPicker`, or a folder dropped in Chromium (`getAsFileSystemHandle`) | in the Worker |
| `dirFromEntry` / `dirFromEntries` | a dropped folder (`webkitGetAsEntry`), or several dropped items as one folder | listed on the main thread by `listForScan`, sent as a `Listing`, read in the Worker through `dirFromListing` |

Firefox's folder upload gives no files when any folder in the tree can't be read, as with macOS's hidden folders on
an SD card. The app says so and suggests a drop, which reads only the folders the scan lists (D17). A scan of `Roms/`
or `Games/` itself sets `romsFolder`, and the UI notes that `Labels/` beside it wasn't read.

### 4.4 Reopening

Where `showDirectoryPicker` exists the handle is stored in the `handles` store (the library record says
`hasHandle`) and "Reopen" asks for permission again. A reload with the same folder (same library id = root name)
restores every edit, because edits are keyed by library and cart id, not by file handle. In a window that looks
private the handle isn't stored and "Reopen" isn't offered: Chromium crashes reading a handle back off the record
(D16). Only "Reopen" reads the `handles` store.

## 5. Labels

| Action | `LabelState` | Rendered from | `Labels/` export |
|---|---|---|---|
| Nothing, no imported label | undefined | text label | nothing |
| Nothing, imported label | (derived) `art`, origin `sd-import`, `art = original` | the imported bytes | the imported bytes, byte for byte |
| Upload | `art`, origin `upload`, crop = default, `art` = bake | the bake | the bake |
| Re-crop any art | same origin, new crop, new bake | the bake | the bake |
| Fetch online | `art`, origin `online`, `art = original` = slot-mini's own label PNG | those bytes | those bytes |
| Use text label | `text` | text label | nothing; warns if the card has a label file, which the zip cannot delete |
| Clear | `none` | bare well | nothing; same warning |
| Reset to imported | undefined | — | — |

- **The stored `art` bytes are canonical**: the app renders exactly the bytes it exports, so re-importing an export
  reproduces every cart byte for byte (brief §5.5 round trip).
- **Bake** (`RenderApi.bakeLabel`, in Rust for determinism): decode PNG/JPEG/WebP, apply EXIF orientation, crop
  `zoom`/`cx`/`cy` at the well's aspect, cover-resample (slot-mini's `cover_rgba`) to `LABEL_EXPORT_SIZE`
  (1280×659, 1024×914), flatten alpha onto black, encode RGB PNG with no `eXIf`/`tEXt` (DECISIONS D6).
- **Crop**: zoom 1 = cover, up to 4, pan clamped so the frame stays inside the image, centre stored normalised
  (05 §4.2). One crop per cart: GB/GBC wells have the same aspect in both shapes. Keyboard: arrows pan (Shift
  faster), `+`/`-` zoom, `0` resets.
- **Online** results never replace an `upload` or `sd-import` label in bulk; for one cart the UI previews and asks
  (04 §5.5).

## 6. Renderer (track A)

### 6.1 Crates

- `crates/cart-templates` (native): rasterises slot's three cart SVGs at scale k with resvg/usvg `=0.48.1`
  (02 §4.2) and resamples the painted device layers (shells, interiors, boards) to k with a pinned, deterministic
  Lanczos-3 written in Rust (DECISIONS D5). A library, plus a bin for inspection.
- `crates/cart-render` (pure: no `std::fs`, `std::env`, `std::time`, threads or randomness): the port, laid out as
  in 01 §7.1 (`geom`, `templates`, `header`, `shell`, `recolour`, `label`, `text`, `face`, `layers`, `compose`,
  `house_label`). Its `build.rs` uses `cart-templates` as a build-dependency to write the k = 3 template set into
  `OUT_DIR`, and copies the device templates (k = 1) from `reference/slot-mini/assets/`. Both are
  `include_bytes!`d; nothing generated is committed (brief §7).
- `crates/cart-render-wasm`: `wasm-bindgen` bindings, one function per `RenderEngine` method, taking and returning
  bytes and small JSON strings (serde_json).
- Pinned: `fontdue = "=0.9.5"`, `png = "=0.17.16"`, `image-webp = "=0.2.4"`, `jpeg-decoder = "=0.3.2"` (01 §5.4,
  04 §2.5).

### 6.2 Pipeline at scale k

1. Choose the shape and the shell (`shell_for`, `gb_shell_of`) from the header and the choice (01 §3).
2. Shell face: recolour off the label box (`overlay`), clear/glitter alpha ×204/255, glitter flecks evaluated at
   `(x / k, y / k)` so each fleck is a k×k block (01 §5.2).
3. Label: imported art is covered straight from full resolution to the scaled box; the text label's layout
   (size, lines, tracking) is chosen **at device scale** and drawn at k× (DECISIONS D8), so line breaks match the
   device.
4. Clip to the silhouette.
5. Clear and glitter: flatten over interior and board with premultiplied `draw_over` (01 §2.9).
6. Box-downscale (port of `Sprite::resized`, premultiplied) so the longer side is the fit size.
7. Place centred on the S×S transparent canvas (S is the Size setting, 1000 by default; DECISIONS D15); add the
   drop shadow beneath (DECISIONS D9). Padding is given in px at 1000 and scaled by S / 1000. With a background
   colour set (D18), draw the result over an opaque fill of that colour.
8. Encode RGBA PNG with fixed settings.

Thumbnails are steps 1–5 at k = 1 with the device templates; gate 1 compares the face from steps 1–4 with
slot-mini's `cart_face_with`, and the flattened stack with the `tilted` recipe.

### 6.3 Gates (CI, `cargo test --workspace`)

1. **Gate 1** (`crates/cart-render/tests/parity.rs`): native, slot-mini crates as dev-dependencies through the
   submodule; the 45 fixtures of 01 §7.3 in one table; compare `(w, h)` and every RGBA byte, including RGB under
   alpha 0.
2. **Gate 2** (`tests/scale.rs`): for every gate-1 fixture, the k = 3 face (flattened) box-downscaled by 3 vs the
   k = 1 face. Metric over pixels where either alpha > 0, colours composited over mid-grey: mean CIEDE2000 < 2.0,
   mean |Δα| < 2, and max per-channel difference and p99 recorded in the test output (DECISIONS D7).
3. **Gate 3** (`tests/golden.rs`): a fixed set of 1000 px PNGs in `tests/golden/`, compared byte for byte natively;
   `UPDATE_GOLDEN=1` regenerates (`.claude/rules/testing.md`). The wasm build is checked against the same goldens
   with a tolerance of 1 level on ≤ 0.01% of bytes, because fontdue's x86 SIMD path differs from the scalar path
   wasm uses (01 §5.4).

### 6.4 WASM API and Workers

`web/src/render/engine.ts` loads the WASM module (`web/src/render/pkg/`, built by `npm run wasm`) and exposes
`RenderEngine`. `web/src/render/client.ts` implements `RenderApi` over a pool of `min(4, hardwareConcurrency - 1)`
(at least 1) Workers (`web/src/render/worker.ts`).

Worker protocol (main ↔ render worker):

```ts
type Req = { id: number; op: keyof RenderEngine; args: unknown[] };      // Uint8Arrays transferred
type Res = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
```

Requests are queued per worker, newest thumbnail first (the visible ones were asked for last); `png` and
`bakeLabel` jump the queue.

## 7. IndexedDB

Database `slot-cart-art`, version 2 (`web/src/store/schema.ts`). Any change bumps the version and adds a migration.
v1 → v2 moved each library's FSA handle from its record into `handles` (D16).

| Store | Key | Value | Written by |
|---|---|---|---|
| `libraries` | `id` (root name) | layout, raw shell files, skipped files, `hasHandle` | ingest |
| `handles` | library id | the library's `FileSystemDirectoryHandle` (read only by "Reopen") | ingest |
| `carts` | `[library, id]` | `RomInfo` + library | ingest (CRCs updated in place) |
| `importedLabels` | `[library, lookup]` | `{lookup, name, blob}` for each `Labels/<SYS>/*.png` | ingest |
| `edits` | `[library, id]` with id `shell:<key>` or `label:<cartId>` | `ShellEdit` or `LabelState` | store (UI actions, art) |
| `blobs` | SHA-256 hex | `{bytes: Blob, type}` (imported, uploaded, baked, fetched images) | ingest, store |
| `crcs` | `${path}\|${size}\|${lastModified}` | crc | ingest |
| `settings` | `'settings'` | `Settings` (merged over `DEFAULT_SETTINGS` on read, so new fields need no migration: D15, D18) | store |
| `artIndex` | host | index body, ETag, identity, times | art |
| `artMisses` | `${host}\|${identity}\|${crc}` | time | art |

Derived view (`StoreApi`): a cart's effective shell is its key's shell edit, else the layered imported choice
(`layered(system, user)`), else the header default. Its label is its label edit, else the paired imported label.
`shellSource`/`labelSource` give the brief's badges: default, imported, online, edited.

## 8. Export (track D)

- **Images**: one cart → `<stem>.png` (brief §4.5). Several → a store-only zip (UTF-8 names, flag bit 11, fixed
  1980-01-01 dates, data descriptors) with `GBA/`, `GB/`, `GBC/` folders, built in the export Worker, which
  renders with `RenderEngine` and posts chunks with progress. The main thread streams them to
  `showSaveFilePicker` where available, otherwise to a Blob download.
  Export worker protocol: `{type:'images'|'labels', ...}` in; `{type:'progress'|'chunk'|'done'|'error'}` out.
- **`Labels/` zip**: `Labels/<SYS>/<stem>.png` (ROM's own spelling) with the stored `art` bytes of every cart whose
  label is `art` (imported, uploaded, fetched or re-cropped), and `Labels/cart_shell.txt` built with the 03 §4.8
  algorithm (`setLine` over the imported user file; `auto` for a reset key that the system file has, otherwise the
  line is removed). Never writes `App/slot-mini/`. The zip is **merged** into the card's `Labels/`; the UI and README
  say so. Stems that cannot hold a shell line, NFD/NFC mismatches and labels the zip cannot remove are reported.
- **Details found in Phase 2**: a label for a cart whose card already has a file in `Labels/<SYS>/` reuses that
  file's name (its own spelling and case), so merging overwrites it rather than adding a second file. Zips use data
  descriptors, which some readers (Java's `ZipInputStream`) reject; slot-mini, desktop unzip tools and browsers
  read them. A cart the art host listed before but no longer lists keeps its earlier miss ("lost"), as slot-mini
  does. The proxy sends CORS headers on errors too, so the app can show why a request failed.
- **Round-trip test**: export → re-import (track B's importer) reproduces every view; a native Rust test feeds the
  exported `cart_shell.txt` and PNGs to slot-mini's real parser and decoder (brief §8).

## 9. Online labels (track D)

- `web/src/net.ts` is the only module that calls `fetch` for anything off-origin. It refuses any URL outside the
  configured art host, and its requests carry no credentials, no referrer and nothing but the path (`index.json`,
  label image paths keyed by CRC).
- Protocol, caching (ETag, 24 h freshness, miss memo), real-before-logo, WebP-before-PNG, limits (4 in flight,
  timeouts, size caps) and the "lost" rule follow 04 §5 exactly.
- Images become labels in Rust (`RenderApi.labelFromArt`: `image-webp` decode, `Label::full` / logo label), so the
  bytes match what slot-mini writes.
- The host defaults to the build-time `VITE_ART_HOST`, else empty = off (DECISIONS D10). With no reachable host the
  feature shows one line and everything else works.
- `proxy/`: a Cloudflare Worker forwarding only `GET` for `index.json` and label image paths to
  `art.slot-cfw.fyi`, with an edge cache, CORS for configured origins and `Expose-Headers: ETag` (04 §4).

## 10. UI (track C)

- **Start**: an empty state with "Open ROMs folder" (and "Reopen <name>" where a handle is stored), and what the
  app accepts.
- **Grid**: virtualised so 1000 carts stay smooth; each card has its thumbnail (rendered on demand when visible),
  stem, system and source badges. Filter by system and text, sort by name, system or source. Selection: checkbox,
  click, Shift+click ranges, select all/none/filtered; keyboard per `.claude/rules/web.md`. A click on a card
  toggles its selection; double-click, Enter or the card's Edit button opens the editor.
- **Editor** (one cart): a large preview of the real PNG at the chosen size on a checkerboard; shell (shape for GB/GBC,
  colour picker, hex, slot's 25-colour palette in `arranged()` order (05 §3), finish); label (replace, crop with pan
  and zoom, reset to imported, fetch online, use text label, clear); reset this cart; download.
- **Bulk edit** for a selection: shape, colour and finish. Reset all with confirmation.
- **Settings**: image size (`OUTPUT_SIZES`, D15), fill, padding (px at 1000), shadow on/off and strength,
  background colour (hex or transparent, D18), art host with a Test button.
- Edits re-render the thumbnail at once and the preview after a short debounce.
- **Errors and empty states** are worded in `web/src/ui/errors.ts`, by DOMException name (Workers post
  `${name}: ${message}`). App-wide failures (IndexedDB unusable, the renderer didn't start) get one persistent
  banner with a next step. A failed action gets a dismissible banner whose action can work ("Choose the folder…").
  Long tasks report in their result dialog (a failed export aborts the sink and discards the partial file). One
  status region announces each outcome once. Editor and Settings failures are inline `role="alert"`. An empty
  library explains itself from the skipped list; an empty filter repeats the search and systems. A full disk
  during label import stops the import and says so.
- **Accessibility:** `e2e/a11y.spec.ts` runs axe-core (WCAG 2.2 A/AA and best practice) on every screen and dialog
  in light and dark mode and fails on any violation. The layout reflows at 320 px, and a selected segment shows a ✓,
  so colour is never the only signal.

## 11. Performance

- Opening 500 ROMs: listing and 0x150-byte header reads are the only work before the grid appears (< 1 s for
  synthetic ROMs). Thumbnails render lazily for visible cards, on several Workers. CRCs follow in the background
  and never block.
- Memory: ROMs are never held whole; zips are streamed; thumbnails are kept as `ImageBitmap`s for visible cards
  only, plus a small LRU. A thumbnail that fails to render tells its card, which shows "No preview" instead of
  loading forever; failures aren't cached, so the card tries again when it next mounts.
- **WASM once:** opening a folder warms the render pool (`render.warm()`). The first render Worker compiles the 9 MB
  WASM and posts the `WebAssembly.Module` back (`web/src/render/wasm.ts`); the other render Workers and the export
  Worker start from it. If a Module can't be posted (`DataCloneError`) or the compile fails, each Worker compiles
  its own.
- **No forced layout on open:** the grid takes its size only from its ResizeObserver (after layout, before paint)
  and adds the overscan rows after the first paint. A forced `clientWidth` read inside the ingest `ready` task used
  to make one 50–140 ms task.
- **CRC batches:** the ingest Worker sends CRC results in batches of 256 or every 500 ms, because each `crc` event
  re-sorts the views in `App`.
- **Measured** (`e2e/perf.spec.ts`, 1000 synthetic ROMs, 4-core container): 0.65–1.4 s to the grid, 0.8–1.9 s to
  the thumbnails in view, no long task in most runs and none over 65 ms. The test's limits are 8 s, 15 s and
  100 ms; it also scrolls to the end and checks the last thumbnails draw.

## 12. Testing

- Rust: the three gates, unit tests per module, and the slot-mini acceptance test
  (`crates/cart-render/tests/export_roundtrip.rs`): slot-mini's own `cart_shell::layered`, `write_choice`, `scan`,
  `label_art` and `cart_face_with` read the exported `cart_shell.txt` (fixtures in
  `tests/fixtures/labels-export/`, written by the TS round trip with `UPDATE_FIXTURES=1`) and draw every kind of
  label this app bakes.
- Vitest: format (03 §7 vectors), ingest over synthetic ROMs (`web/src/test/roms.ts`), store derivation, zip
  structure, the `Labels/` export/re-import round trip (`web/src/export/roundtrip.test.ts`: every cart's
  view after re-import equals its view before export), art client with mocked fetch, proxy with mocked fetch, UI components
  with fakes.
- Playwright (`e2e/`): a synthetic SD card (`e2e/sdcard.ts`: generated ROMs, gradient labels, both
  `cart_shell.txt` files, a zipped ROM, an `Imgs/` folder) is written into the origin-private file system and
  returned by a stubbed `showDirectoryPicker`, so the tests use the real File System Access path with real,
  storable handles. (Playwright's upload for `<input webkitdirectory>` sends empty files for non-ASCII names.)
  Tests: open and import, thumbnails drawn, edits persist across a reload and Reopen, a single 1000×1000 RGBA PNG,
  the selection zip's `GBA/`/`GB/`/`GBC/` folders, the `Labels/` zip, keyboard-only selecting, editing and
  downloading, and online labels against a mocked art host (`e2e/online.spec.ts`: CRC-keyed GETs only, no
  replacing an imported label without asking, an unreachable host fails gracefully). The network guard
  (`e2e/network-guard.ts`) is automatic and watches the whole browser context, Workers included; `allowedHosts`
  admits the mocked host.
