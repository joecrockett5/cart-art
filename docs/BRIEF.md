# Brief: slot cart art (working name `slot-cart-art`)

> This is the maintainer's original brief, kept verbatim (2026-12-03). Decisions taken while building are in
> `docs/DECISIONS.md`; progress is in `docs/PROGRESS.md`.

You are the lead agent building a new web app from an **empty repository**. You will plan, set up the repo's
guidelines, and orchestrate subagents to do the research and implementation. Read the whole brief before you start.

## 1. What we are building

A static web app, hosted on GitHub Pages, that turns a folder of Game Boy, Game Boy Color and Game Boy Advance ROMs
into **cartridge images for emulator frontends that accept custom art**.

- Each image is a **1000×1000 px PNG**. A single cartridge sits in the centre and every other pixel is transparent.
- The carts look exactly like the carts drawn by **slot-mini** (a launcher for the Miyoo Mini Plus) and by
  **slot**, the original project it was copied from. This means the same shells, colours, finishes, label placement
  and text-label fallback.
- Users can customise each cart (shell and label), preview it, select one or many, and download them.
- Users can import the carts and labels they already made on a slot-mini SD card, and export their edits back
  to the card in slot's file format.
- **Everything runs in the browser.** ROMs never leave the user's machine and there is no backend. The one
  exception is the optional label proxy described in §5.4.

## 2. Reference projects (add as git submodules, read-only)

Add these under `reference/` as submodules pinned to specific commits. Never edit them.

| Path | Repo | Why |
|---|---|---|
| `reference/slot-mini` | https://github.com/joecrockett5/slot-mini | The cart renderer, file formats, SD layout and label-service client this app must match. Main was at `57fa101` when this brief was written. |
| `reference/slot` | https://github.com/BrandonKowalski/slot | The original project and the source of the **vector cart art**. It was at `07c4a33` when this brief was written. |

Before you design anything, read these in slot-mini:

- `crates/slot-mini-ui/src/cart.rs`: cart composition, label boxes (`label_panel`, `GB_LABEL_*`, `GBC_LABEL_*`),
  `cart_face_with`, `neutral_shell`, `dress`, clear-shell interiors, the text label (`text_label`, `clean_label`,
  `label_colour`).
- `crates/slot-mini-ui/src/hue.rs`: recolouring and the fallback hue for each title.
- `crates/slot-mini-ui/src/shell.rs`: default shells keyed by the GBA header game code (e.g. `AXV` → red translucent),
  and `Finish`.
- `crates/slot-mini-ui/src/silhouette.rs` and `house_label.rs`: masks and the generated label.
- `crates/slot-mini-store/src/cart_shell.rs`: the shell-choice format and how the two shell files are layered.
- `crates/slot-mini-store/src/gb.rs`: GB/GBC header parsing and `Class`.
- `crates/slot-mini/src/art/{index,jobs,make}.rs`: the online label service protocol.
- `README.md` §"Labels, shells and the cart studio" and `docs/SYNC.md`: the SD card layout.
- `assets/`: the device's raster templates (`gba_neutral.png` is 360×212; `gb_neutral.png` and `gbc_neutral.png`
  are 312×337; there are also `*_clear.png`, `*_interior.png`, board and chip images).

Read these in slot:

- `crates/slot-ui/assets/*.svg`: `cart.svg`, `gb_cart.svg`, `gbc_cart.svg`, `*_detail.svg`, `chip.svg`, `board.svg` and
  others. **These are the masters.** The device PNGs are rasterised from them.
- `crates/slot-ui/examples/raster_templates.rs`: the rasterising pipeline (resvg/usvg, `neutral_shell`, and the
  edge fix shared by GB and GBC).

slot's Cart Studio (https://studio.slot-cfw.fyi) is the UX reference for the editor. If its source is public, add it as
a third reference submodule. Otherwise use the live site for UX only and copy none of its code or assets.

## 3. Licence

All of the reused code and art is **GPL-3.0-or-later**, so this repo is GPL-3.0-or-later as well. Ship `LICENSE`. Put a
header on every file ported from slot or slot-mini that names the source file and commit and lists what changed,
following slot-mini's convention (see the top of `cart.rs`). Check that every bundled font and image is licensed for
redistribution and record each one in `licenses/` and `docs/THIRD-PARTY.md`.

## 4. Decisions already made (do not reopen them)

1. **Renderer:** Rust compiled to WASM (`wasm-bindgen`), running in a Web Worker. It must match the device's output.
2. **Systems:** GBA, GB and GBC, with every shell slot-mini draws: the GB/GBC `auto` / `notched` / `rounded` outlines and
   the `solid` / `clear` / `glitter` finishes.
3. **Label sources:** a per-cart upload with crop and position controls, import from a slot-mini SD card, slot's online
   art service, and the automatic text label when nothing else exists.
4. **Composition:** a flat, front-on cart, centred. Global settings, saved locally, control how much of the canvas the
   cart fills (default: its longer side takes 90% of 1000 px), padding, and a soft drop shadow (on by default, with
   adjustable strength). Output is deterministic: the same inputs give byte-identical PNGs.
5. **Downloads:** a single cart downloads as `<rom stem>.png` (the ROM's file name with its last extension replaced,
   e.g. `Pokemon - Emerald Version (USA).gba` → `Pokemon - Emerald Version (USA).png`). Several carts download as one
   zip with a folder per system (`GBA/`, `GB/`, `GBC/`).
6. **Write-back:** also export a slot-format `Labels/` zip (§5.5) that the user copies onto the SD card.
7. **Stack:** the lead agent chooses, keeping it lean. The default is Vite, TypeScript, a light UI library (Svelte or
   Preact), Vitest, Playwright, and GitHub Actions deploying to Pages. Record the choice in `docs/DECISIONS.md`.

## 5. Functional requirements

### 5.1 Loading games

- "Open ROMs folder" uses `<input type="file" webkitdirectory>`, which works in every browser. Where the File System
  Access API exists, use it too so the folder can be reopened.
- Accept a plain folder of ROMs, an **Onion SD root** (`Roms/{GBA,GB,GBC}/`) or a slot card (`Games/<sys>/`).
  Recognise `.gba`, `.gb` and `.gbc`. List zipped ROMs as "not supported yet" rather than failing silently.
- Read the headers: the GBA game code at 0xAC and the GB/GBC CGB flag. Classify carts exactly as slot-mini's `Class`
  does, and pick default shells the way `shell.rs` does.
- Compute the CRC32 of each ROM in a Worker, streaming, so large libraries stay responsive. Cache by name, size and
  mtime in IndexedDB.
- Key each cart by its **NFC-normalised** stem, as `cart_shell::key` does.

### 5.2 Importing from a slot-mini SD card

When the selected root contains `Labels/`:

- Labels come from `Labels/{GBA,GB,GBC}/<stem>.png`.
- Shells come from `Labels/cart_shell.txt`, layered over `App/slot-mini/data/cart_shell.txt` exactly as
  `cart_shell::layered` does. A value of `auto` removes the system-level choice, and unreadable lines are skipped.
  - Line format: `<rom stem> = <shape> <hex colour> <finish>`, where shape is `auto|notched|rounded`, colour is
    `rrggbb` and finish is `solid|clear|glitter`.
- Show each cart's source: imported, edited, online, or default.

### 5.3 Editor

- A grid of live cart thumbnails with filter by system or text and sort. Selection: checkbox, shift-click ranges,
  select all, select none, and select filtered.
- A detail editor for one cart. The shell editor has shape (GB/GBC), colour (picker, hex input, and the slot default
  palette), and finish. The label editor has replace, crop with pan and zoom (default: cover and centre-crop at slot's
  aspect, 1.94:1 for GBA and 1.12:1 for GB/GBC), reset to imported, fetch online, use text label, and clear.
- Bulk edit applies the same shell or finish to every selected cart.
- Persist every edit in IndexedDB, so a reload with the same folder restores the session. Offer "reset this cart"
  and "reset all".
- Show a large live preview of the real 1000×1000 output, with a checkerboard background so transparency is visible.

### 5.4 Online labels (slot's art service)

- Use the same protocol as slot-mini: `index.json` keyed by the ROM's CRC32, with image paths, `.webp` preferred
  before `.png`. Port the logic from `art/index.rs` and `art/jobs.rs`. Send only CRCs, never ROM data.
- **CORS:** on 2026-12-03, `https://art.slot-cfw.fyi/index.json` returned 200 with **no** `Access-Control-Allow-Origin`
  header, so the browser cannot fetch it directly. Make the art host a setting. Ship an optional, tiny,
  documented proxy in `proxy/` (a Cloudflare Worker is a good default) that only forwards `GET` for `index.json` and
  label image paths, caches them, and adds CORS headers. When no reachable host is configured, the feature is
  disabled with a one-line explanation, and the rest of the app works as normal.
- Be polite to the service. Cache the index with its ETag, fetch labels only when asked or for "fetch missing for the
  selected carts", and cap the number of requests in flight.
- Never overwrite a label the user imported or uploaded without asking.

### 5.5 Export

- **Images:** "Download" on one cart, and "Download selected" (a zip) for many. The zip is built with streaming in a
  Worker so hundreds of carts don't exhaust memory, and it reports progress.
- **`Labels/` zip:** contains `Labels/<SYS>/<stem>.png` for each cart whose label was imported, uploaded, fetched or
  re-cropped, and `Labels/cart_shell.txt`. The label PNGs must be accepted by slot-mini as they are, which means
  the crop is **baked in** because the format has no crop metadata. Update `cart_shell.txt` the way `set_line` does:
  keep lines for carts that were not touched, replace lines for edited carts, and write `auto` where a cart was reset
  but the system file still has a choice for it. Never touch `App/slot-mini/`.
- Every exported label must round-trip: importing the exported zip must reproduce the same carts.

### 5.6 Rendering at 1000 px

The device templates are 360 px wide, and upscaling them is not acceptable. Do this instead:

- Rasterise slot's SVG masters at a scale where the cart's longer side is at least the largest output size (≥ 1000 px).
  Use the same pipeline steps as `raster_templates.rs`, and generate the templates at build time.
- Port the composition (recolour, finish, clear interior, label fit, text label, silhouette clip, shadow) so it is
  parameterised by scale. Where a function in slot-mini's crates compiles for `wasm32-unknown-unknown` and is pure,
  depend on it through the submodule. Otherwise port it, with the attribution header.
- **Parity gates** (automated tests):
  1. At device scale, using the device's own templates, the port's output is **pixel-identical** to slot-mini's
     `cart_face_with` for a fixture set. The set covers every system, shape and finish, plus imported-label,
     text-label and header-default carts.
  2. At 1000 px, the output downscaled to device size is within a small, documented tolerance of the device render
     (e.g. mean ΔE < 2, max per-channel diff recorded).
  3. Golden PNGs are kept for a fixed set of 1000 px renders, and any change to them must be reviewed.

## 6. Repository guidelines (create these first)

Create the guidelines and rule files in the first phase, before any feature code:

- `CLAUDE.md`: short. What the project is, where the brief and progress files are, the build and test commands, the
  non-negotiables (no ROMs in git, reference submodules are read-only, GPL attribution headers, ROMs never leave the
  browser), and how to ship. Link to the files below rather than repeating them.
- `.claude/rules/*.md`: path-scoped rules, using `paths:` frontmatter:
  - `renderer.md` for `crates/**`: rules for porting and attribution, the parity gates, determinism, no `std::fs` in
    renderer code.
  - `web.md` for `web/**`: Workers for heavy work, IndexedDB schema versioning, accessibility (keyboard selection,
    labelled controls), no tracking or analytics, and no network calls except to the configured art host.
  - `testing.md`: fixture rules. Generate **synthetic ROMs** with valid headers in the test setup and never commit
    commercial ROMs or label art you have no right to. Also the golden-image update procedure.
- `.claude/agents/*.md`: reusable subagent definitions (see §7) with tools limited to each role.
- `.claude/settings.json`: a permission allowlist for the project's routine read-only and build commands (cargo,
  wasm-pack/wasm-bindgen, npm/pnpm scripts, playwright).
- `CONTRIBUTING.md`, `docs/DECISIONS.md` (dated ADR-style entries), `docs/PROGRESS.md`, `docs/THIRD-PARTY.md`,
  `.github/pull_request_template.md`, `.editorconfig`, `rustfmt.toml`, the linters for the chosen stack, and
  `README.md` (what it does, privacy, how to use it, how to self-host, and how to deploy the proxy).
- `.github/workflows/`: CI (fmt, clippy, cargo tests including the parity gates, wasm build, type-check, unit tests,
  Playwright e2e) and a Pages deploy on `main`. Pin action versions.

**Shipping rule (put it in `CLAUDE.md`):** work on a branch, open a PR into `main`, and merge it once CI passes.
Merging to `main` deploys the site. Bump the version in the root manifest on every change users can see.

## 7. How to work: orchestrate with subagents

You are the lead. Keep the plan, the decisions and `docs/PROGRESS.md`. Delegate the reading and building to
subagents, give each one a narrow and explicit scope, and check what they return.

**Phase 0: bootstrap (you).** Create the repo skeleton, add the submodules, and write the §6 files. Exit when CI is
green on an empty build and `PROGRESS.md` lists the phases.

**Phase 1: research (parallel, read-only subagents).** Each one writes a report to `docs/research/` with file and line
citations into the submodules:

1. *Renderer map*: every function, constant and asset in the cart pipeline, in call order, with notes on whether it
   compiles for wasm32 and what has to change for scale.
2. *Vector masters*: how each device PNG is derived from the SVGs, and a plan for high-resolution templates.
3. *File formats and SD layout*: Labels, both shell files and how they are layered, NFC keys, the Onion and slot
   layouts, and edge cases taken from slot-mini's tests.
4. *Art service*: the protocol, response shapes, caching and error handling as slot-mini implements them, plus the
   CORS status and a proxy design.
5. *Studio UX*: the controls Cart Studio and slot-mini's on-device studio offer, as an editor checklist.

Then you write `docs/ARCHITECTURE.md` (modules, the WASM API surface, Worker messages, the IndexedDB schema, and the
directory each track owns) and record the decisions.

**Phase 2: build (parallel tracks, each owning separate directories).** Use worktrees when tracks run at the same
time, and never give two subagents the same files.

- **A. Renderer** (`crates/`): templates, the scale-aware port, the WASM bindings and the parity gates.
- **B. Ingest** (`web/src/ingest/`, Workers): folder loading, layout detection, header parsing, CRC, SD import and
  the IndexedDB store.
- **C. Editor UI** (`web/src/ui/`): grid, selection, the editor and preview, against a stub of the renderer API until
  A lands.
- **D. Export and online labels** (`web/src/export/`, `web/src/art/`, `proxy/`): the zips, write-back, the art client
  and the proxy.

**Phase 3: integrate (you), then review.** Wire the tracks together. Run a fresh **reviewer** subagent that gets the
brief and the diff, not your conclusions. It checks every acceptance criterion in §8 and reports failures with
evidence. Fix what it finds, then run another fresh reviewer.

**Phase 4: polish and ship.** Cover performance on 1000 synthetic ROMs, accessibility, empty and error states, and the
README with screenshots. Then open the PR, merge once CI is green, and confirm the Pages deploy.

Rules for orchestrating:

- Every subagent prompt states the goal, the files it owns, the files to read, what is out of scope, and the evidence
  to return (test output, screenshots, file paths).
- Subagents report facts with evidence. You verify anything surprising before acting on it.
- Update `docs/PROGRESS.md` at the end of every phase and before you stop. A fresh session must be able to resume from
  that file alone.
- Keep each phase's commits focused. Don't commit generated templates if the build can produce them. If you do commit
  them, record their source SVG hash.

## 8. Acceptance criteria

- [ ] Opening a folder of 500 synthetic ROMs shows thumbnails within a few seconds, and the UI never freezes.
- [ ] The renderer parity gates (§5.6) pass in CI.
- [ ] A slot-mini SD card's `Labels/` and both shell files import, and the carts look as they do on the device.
- [ ] Every shape, finish and colour edit appears in the preview at once and survives a reload.
- [ ] Downloading one cart gives `<stem>.png`: 1000×1000, RGBA, a transparent background, and the cart centred.
- [ ] Downloading several gives a zip with `GBA/`, `GB/` and `GBC/` folders and the correct names, including names
      with Unicode, brackets and dots.
- [ ] The `Labels/` export round-trips, and slot-mini accepts it (checked by a test using slot-mini's parser via the
      submodule).
- [ ] Online labels work through the proxy and fail gracefully without it. No ROM bytes are ever sent.
- [ ] Nothing is sent over the network except art-host requests. A Playwright test fails on any other request.
- [ ] Keyboard-only use covers selecting, editing and downloading.
- [ ] CI is green, the site is deployed to Pages, and the README is complete.

## 9. Out of scope (for now)

Other systems, zipped ROMs, angled or 3D presets, accounts, and any server beyond the optional proxy. Writing straight
to the SD card through the File System Access API is a possible later addition: note it in `docs/DECISIONS.md` but
don't build it.

## 10. Open items for the maintainer

These are placeholders to settle when needed. Don't block on them:

- The repo name and the Pages URL or custom domain.
- Where the proxy is hosted, and whether to ask slot's maintainer to add CORS headers to `art.slot-cfw.fyi`. That
  request is for the maintainer to make: you must not contact anyone.
