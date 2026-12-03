# 05: Studio UX: an editor checklist from Cart Studio and the on-device studio

Status: research note (read-only survey). Sources:

| Reference | Commit |
|---|---|
| `reference/cart-studio-web` | `2ea681d` (builds against slot `30777d0`) |
| `reference/slot-mini` | `57fa101` |
| `reference/slot` | `07c4a33` |

Every claim cites `reference/<repo>/<path>:<line>`. Brief references are to `docs/BRIEF.md`. Rendering internals,
file formats and the art-service protocol are out of scope here.

Path shorthands used below:

| Shorthand | Full path |
|---|---|
| `csw/` | `reference/cart-studio-web/` |
| `sm/` | `reference/slot-mini/` |
| `sl/` | `reference/slot/` |
| `smui/` | `reference/slot-mini/crates/slot-mini-ui/src/` |
| `smapp/` | `reference/slot-mini/crates/slot-mini/src/` |

---

## 0. Headline findings

1. **Neither reference offers crop, pan or zoom.** Every label is a fixed centre **cover** fit, done twice:
   - first when art becomes a label file (`smui/house_label.rs:396-416`, `Label::full`);
   - again when the device pastes the file into the label box (`smui/cart.rs:215-219` → `smui/art.rs:18-39`).

   The brief's crop editor (§5.3) is therefore new UI. Its ranges are proposed in §4 below.
2. **Cart Studio has no multi-select, filter, sort or bulk edit.** It has platform tabs and one-cart-at-a-time
   editing (`csw/web/studio.js:851-883`). Everything in brief §5.3 about grid selection is also new.
3. **Cart Studio has per-cart undo, redo and revert**, which the brief does not mention (`csw/web/history.js`,
   `csw/web/editor.js:327-344`). Recommendation: **IN**.
4. The slot default palette has **25 presets**, each a colour **and** a finish (`sl/crates/slot-ui/src/shell.rs:228-278`).
   Both studios show them in an arranged order: neutrals light→dark, then colours by hue
   (`sl/crates/slot-ui/src/palette.rs:58-94`, `csw/web/palette.js:17-23`).
5. The label sizes disagree across sources:
   - House label files are **1280×661** and **1024×901** (`smui/house_label.rs:18-22`).
   - The device label boxes are **264×136** (1.941:1) and **223×199** (1.1206:1) (`smui/cart.rs:36-52`).
   - The docs suggest **1024×914** for GB (`sl/site/docs/guide/customizing.md:9-13`).

   See §4.

---

## 1. Cart Studio (web): every control

### Keyboard shortcuts at a glance

| Key | Context | Action | Source |
|---|---|---|---|
| Tab / Shift-Tab | page | moves focus (cards are `tabindex=0`, `role=button`) | `csw/web/index.html:240-249` |
| Enter / Space | focused card | opens the editor | `csw/web/studio.js:310-346` |
| Esc | editor | closes an open popover, else closes the editor | `csw/web/editor.js:331-337` |
| Ctrl/⌘+Z | editor | undo | `csw/web/editor.js:338-341` |
| Shift+Ctrl/⌘+Z or Ctrl/⌘+Y | editor | redo | `csw/web/editor.js:342` |
| (none) | editor | shortcuts are ignored while focus is in the game search box | `csw/web/editor.js:338` |
| Esc | fill dialog | blocked until the user answers | `csw/web/studio.js:1508-1510` |

There are no other shortcuts. There is no grid arrow-key navigation, no select-all and no download shortcut.

### 1.1 Loading

| Control | What it does | Default / notes | Brief map | Rec. |
|---|---|---|---|---|
| "Get Started" button | Opens the "choose SD card" dialog: 3 steps, Cancel, "Choose SD Card". | `csw/web/index.html:47,103-115` | §5.1 Open folder | IN (as "Open ROMs folder") |
| Directory picker | Uses `showDirectoryPicker` (readwrite) where available. Otherwise a `<label>` wraps `<input type=file webkitdirectory>`. The dialog copy differs per mode. | `csw/web/studio.js:1436-1555`, `csw/web/index.html:113` | §5.1 (same dual path) | IN |
| Loader meter | `role=status`. Text changes "Reading your SD card…" → "Finding your games…". | `csw/web/index.html:50-53`, `csw/web/studio.js:546-551` | §8 "UI never freezes" | IN (in spirit) |
| Progress bar and text | Shows "Reading N of M: stem" while CRCs stream. | `csw/web/index.html:62-65`, `csw/web/studio.js:575-581,638-646` | §5.1 CRC in a Worker | IN |
| "How It Works" / help dialog | Four steps plus a sizes table. The table is computed from the device label boxes (`label_boxes()`). | `csw/web/index.html:48,117-133`, `csw/web/studio.js:1030-1047` | none | OPTIONAL (a sizes table is useful next to the crop UI) |
| Drag-and-drop a PNG onto a card face | Sets a custom logo for that cart. | `csw/web/studio.js:310-346` | §5.3 label "replace" | IN, but as *replace label* |

### 1.2 Grid / list

| Control | What it does | Default / notes | Brief map | Rec. |
|---|---|---|---|---|
| Card (`article.cart`) | Shows the face canvas, stem, file name and matched game. Focusable; click, Enter or Space opens the editor. aria-label is "Edit <name>". Twins (same title) show the file stem. | `csw/web/index.html:240-249`, `csw/web/studio.js:310-346`, `csw/web/card.js:70-77` | §5.3 grid of live thumbnails | IN (add a checkbox) |
| Per-card status line | Lines such as "Reading the ROM…", "Looking it up…", "Loading the real label…" and "Matched by name to X". The state machine is error / has-label / looking / unfilled / needs-logo / ready. | `csw/web/studio.js:144-151,301-308` | §5.2 "show each cart's source" | IN (as a source badge: imported / edited / online / default) |
| Platform tabs | One tab per platform present, in order GBA, GBAV, GBC, GB. Hidden when there is only one platform. Short names are used when all four appear. Switching hides other carts (no rebuild) and closes the editor. | `csw/web/index.html:69`, `csw/web/studio.js:851-883` | §5.3 "filter by system" | IN as a filter (chips or select), combinable with text |
| Sort order | Fixed: platform, then stem. | `csw/web/card.js:78-85` | §5.3 "sort" | Use as the default sort. Add name, system, source and "edited first". |
| Paint coalescing | Repaints are batched per animation frame so slider drags stay smooth. | `csw/web/studio.js:348-357` | §8 responsiveness | IN (technique) |
| Fetch concurrency | `limiter(4)`. | `csw/web/studio.js:46` | §5.4 "cap requests in flight" | IN (same cap is reasonable) |

### 1.3 Selection

Cart Studio has **none**. There are no checkboxes, no ranges and no select all/none/filtered. The brief's selection
model (§5.3) and bulk edit are new; see §6, P1.

### 1.4 Shell (editor aside)

| Control | What it does | Default / notes | Brief map | Rec. |
|---|---|---|---|---|
| Shell row and swatch popover | One popover. The "Automatic" key comes first, then the presets (aria-label "Plastics") in arranged order, then "Custom…" (`<input type=color>`). The row label shows "Automatic", the preset name, or `#hex`. | `csw/web/index.html:195-207`, `csw/web/editor.js:73-90,142-195`, `csw/web/studio.js:1312-1323` | §5.3 colour: picker and palette | IN. **Add a hex text input** (the brief requires one and Cart Studio lacks it). |
| Automatic (default) | Clears the cart's shell override, **outline included**, so the header default applies. | Default = Automatic. `csw/web/editor.js:305-308`, `csw/web/studio.js:1343-1345` | §5.3 reset; §5.5 write `auto` | IN, and name it "Automatic (from header)" |
| Preset click | Sets colour **and** finish together and keeps the outline. | `csw/web/editor.js:298-304` | §5.3 palette | IN (matches the device: `smapp/studio.rs:301-329`) |
| Custom colour | Changes the colour only. A colour-picker drag counts as one undo step. | `csw/web/editor.js:17-37,309-311` | §5.3 picker | IN |
| Swatch tooltips | Instant name tooltip on hover or focus. Names are title-cased, but small words (in/of/the/and) stay lowercase. | `csw/web/editor.js:223-243`, `csw/web/studio.js:1305-1317` | none | IN |
| Finish (segmented) | Solid / Clear / Glitter. **Disabled while the shell is Automatic.** | `csw/web/index.html:208-217`, `csw/web/editor.js:185,318-325` | §5.3 finish | IN, but **do not disable**: picking a finish on Automatic should pin the header colour (the device allows it, `smapp/studio.rs:354-364`) |
| Outline (segmented) | Auto / Notched / Rounded. Hidden for GBA. | `csw/web/index.html:218-227`, `csw/web/editor.js:186` | §5.3 shape (GB/GBC) | IN. Show for GB **and** GBC; hide for GBA. |
| `canShell` guard | Editing is disabled while the cart is still being looked up, or when the stem cannot be a `cart_shell` key. | `csw/web/studio.js:1372-1418`, `csw/src/choice.rs:83` | §5.2 key rules | IN (the guard, with a tooltip explaining why) |
| Background (logo ground) | Uses the same palette for the colour behind a logo-only label. Enabled only for logo labels. | `csw/web/index.html:181-193`, `csw/web/studio.js:1347-1357` | none | OUT (no logo labels in our brief; revisit with text-label colour) |

### 1.5 Label (editor aside)

Cart Studio's label is a choice among **tiles** in a `role=group` (`csw/web/index.html:170-180`,
`csw/web/editor.js:114-140,256-280`):

| Tile | What it does | Brief map | Rec. |
|---|---|---|---|
| "card" (wide, ON CARD badge) | The label already on the SD card. | §5.3 "reset to imported" | IN (as a *Reset to imported* button) |
| "Real Label" (DEFAULT badge) | Online scan. | §5.3 "fetch online" / §5.4 | IN, disabled with a one-line reason when there is no host |
| "Logo Only" (DEFAULT badge) | Online logo on a colour. | none | OUT |
| "+ Custom label" | Opens a PNG picker (`accept="image/png,.png"`). Clicking again picks another file. | §5.3 "replace" | IN. Accept PNG, JPEG and WebP. |
| "+ Custom logo" | Uploaded logo on a background. | none | OUT |
| Tile errors | "Couldn't load. Click to try again" (retry), "None for this game", and an unreadable-file banner. | §5.4 graceful failure | IN (in spirit) |

Other label controls:

| Control | What it does | Brief map | Rec. |
|---|---|---|---|
| Game row | A field button opens a popover with search (aria-label "Search the game database") and a hits list. It re-matches a cart to a database entry. | (§5.4 only by CRC) | OUT (could be a later "match manually") |
| "Fill unlabelled carts…" | Dialog with Real Label or Logo Only. It is asked only when both kinds of art exist, and it only touches carts with no label. | §5.4 "fetch missing for the selected carts" | IN as "Fetch missing (selected)". Keep its rule of **only filling unlabelled carts**. |
| Text label | **Not present** in Cart Studio. | §5.3 "use text label" | IN (from the device; see §2) |
| Clear | **Not present.** | §5.3 "clear" | IN. Define what a cleared cart renders (see §6, open questions). |

Note: Cart Studio's write step **skips a label that appeared on the card meanwhile** unless replace is set
(`csw/web/card.js:229-267`). This is the same "never overwrite without asking" rule as brief §5.4.

### 1.6 History / undo

| Control | What it does | Default / notes | Rec. |
|---|---|---|---|
| Undo | Button with title "Undo (⌘Z)". | `csw/web/index.html:230-236` | IN |
| Redo | Button with title "Redo (⇧⌘Z)". | `csw/web/index.html:230-236` | IN |
| Revert | Returns to the snapshot taken when the editor opened. Revert is itself undoable. | `csw/web/history.js` visit/revert; tests `csw/web/history.test.mjs:81-110` | IN, alongside the brief's "reset this cart", which goes back to imported/default |

How history works:
- It is per cart and in memory only, so it is not persisted.
- A change that changes nothing is not a step.
- Colours compare by value.
- One step covers every field a change touched.
- Nothing steps while a cart is still being looked up.
- Sources: `csw/web/history.js:3-18`, `csw/web/history.test.mjs:24-142`.

Recommendation: **IN**, and extend it so a bulk edit is one undo step across the selection.

### 1.7 Export / write

| Control | What it does | Brief map | Rec. |
|---|---|---|---|
| "Write to card" / "Download labels" | Writes directly with File System Access, or downloads `labels.zip`. Hidden when there is nothing to write. The count is ready carts plus shell changes. | §5.5 `Labels/` zip | IN as a zip only (direct write is §9 out of scope) |
| Zip contents | Label PNGs, `Labels/cart_shell.txt`, and other existing Labels files carried over. | §5.5 | IN: merge rules per `set_line` |
| Shell merge | Writes `auto` where the system file still has a choice. | §5.5 (same rule) | IN |
| Zip guide dialog | Mac / Windows / Linux segmented control (OS auto-detected), steps, "Download again", "Done". | none | IN (lightweight "how to copy to your card") |
| Eject reminder | Message in the write bar after a direct write. | none | OUT (no direct write) |
| Write problems | A banner lists files that failed. The zip notes files it could not read. | §5.5 reliability | IN |
| Progress | Progress bar. The zip loop yields `setTimeout(0)` per cart. | §5.5 progress | IN (Worker-based) |

Sources:
- Write bar and button: `csw/web/index.html:72-75`, `csw/web/studio.js:885-897`.
- `writeLabels` (zip contents, progress): `csw/web/studio.js:1129-1301`.
- Shell merge: `csw/web/studio.js:194-199`, `csw/src/choice.rs:65-81`.
- Write problems: `csw/web/studio.js:1197-1203,1288-1290`.
- Zip guide: `csw/web/index.html:135-150`, `csw/web/studio.js:971-1003`.

Not in Cart Studio: single-cart "Download" PNG, "Download selected" image zip, and the 1000 px preview. These are new
(§5.5, §5.3).

### 1.8 Settings

Cart Studio has **no settings panel**:
- The art host comes only from a `?art=` query parameter, default `https://art.slot-cfw.fyi/` (`csw/web/studio.js:168`).
- The device's own settings are read from the card (`csw/web/card.test.mjs:281`).

Brief §5.4 needs an **art host setting**. Rec: IN, as a small settings dialog with host, test, and a status line.

### 1.9 Notices, banners and errors

| Pattern | Source | Rec. |
|---|---|---|
| Dismissible "NEW" notice. Dismissal is stored in localStorage and wrapped in try/catch, so storage failures still show it. | `csw/web/index.html:38-41`, `csw/web/notice.js`, `csw/web/notice.test.mjs:22-34` | IN (e.g. for "online labels need a proxy") |
| Global `role=alert` banner with **Retry** and **Copy log** buttons. | `csw/web/index.html:60`, `csw/web/studio.js:583-608` | IN |
| Fatal error: "out of memory / internal error, reload". | `csw/web/studio.js:49,282-293` | IN |
| Empty or invalid folder messages: no games (select the root), unreadable folder (browser quirks), loose ROMs (move into platform folders). | `csw/web/card.js:87-93`, `csw/web/studio.js:610-636` | IN (adapted to plain / Onion / slot layouts) |
| Per-ROM error: "Could not read this ROM: …" on the card. | `csw/web/studio.js:707` | IN |
| Database load failure: banner with Retry. | `csw/web/studio.js:721-751,1420-1434` | IN for the art index |

---

## 2. On-device studio (slot-mini and slot)

The studio opens with **SELECT** on the shelf (`smapp/app.rs:1017`). On close it:
- saves the label;
- writes `cart_shell::write_choice` if the shell changed;
- restocks the shelf (`smapp/app.rs:1259-1298`).

### 2.1 Rows (order and when shown)

Rows enum `smapp/studio.rs:12-18`, visibility `rows()` `smapp/studio.rs:159-175`, names
`smapp/studio_view.rs:181-189`.

| # | Row (display name) | Shown when |
|---|---|---|
| 1 | Label Printer | slot-mini: always offered (`smapp/studio_ui.rs:119-124`). Without Wi-Fi it explains instead. slot: always present. |
| 2 | Label Color | the cart wears a logo or a text label |
| 3 | Shell Color | always |
| 4 | Finish | always |
| 5 | Shape | GB / GBC only |

The Label Printer sheet offers, in this order:
- **Existing**, **Real** and **Logo** in slot-mini, plus **Title** for a text label (`smapp/studio.rs:27-32,123-157`).
- slot adds **Hand** ("Handwritten", a marker label), offered only when the cart already has a label and is writable
  (`sl/crates/slot/src/studio.rs:195-206,252-278`).
- An artless cart adopts the text label in its `label_colour` (`smapp/studio.rs:123-157`).

### 2.2 Controls and keys

| Screen | Keys | Behaviour | Source |
|---|---|---|---|
| List | Up/Down | move between rows (wraps) | `smapp/studio.rs:399-435` |
| List | A | opens the sheet (labels) or chips (colours) | same |
| List | Left/Right | cycle finish or shape in place | same |
| List | B | close | same |
| Chips (palette) | d-pad | grid navigation, 5 columns | `sl/crates/slot-ui/src/palette.rs:96-127` |
| Chips (palette) | A | pick | same |
| Custom | Up/Down | choose the R/G/B channel | `smapp/studio.rs:511-560` |
| Custom | Left/Right | nudge the channel ±1, clamped | `smapp/studio.rs:380-397` |
| Custom | X | reset to the starting colour | `smapp/studio.rs:511-560` |
| Custom | Y | opens Hex | same |
| Custom | B | back | same |
| Hex | Left/Right | move between digits | `smapp/studio.rs:561-609` |
| Hex | Up/Down | change the digit (mod 16) | same |
| Hex | X | reset | same |
| Hex | B | back | same |

Screens: List, Sheet, Chips, Custom, Hex (`smapp/studio.rs:35-58`). On-screen legends: `smapp/studio.rs:614-635`.

Palette chip grid layout (`sl/crates/slot-ui/src/palette.rs:68-94`):
- First group: **Current**, **Auto**, **Custom**.
- A 14 px gap, then neutrals.
- A gap, then colours.
- 5 columns.

The `chip_in_use` highlight marks the active chip (`smapp/studio.rs:279-299`).

### 2.3 Orders, defaults and constraints

- **Finish order:** Solid → Clear → Glitter, cycling (`smapp/studio.rs:354-364`).
  - On the device, finish is always editable, including on Automatic.
- **Shape order:** Auto → Notched → Rounded (`smapp/studio.rs:366-378`). Only GB/GBC carts have the row.
  - The shape chooses the **label box**: Notched → GB box, Rounded → GBC box (`smui/cart.rs:115-127`).
  - Auto resolves by header class: Colour-only → Rounded; Original and Dual-mode → Notched (`smui/cart.rs:150-165`,
    `sl/site/docs/guide/customizing.md:30-43`).
  - So the crop aspect for GB/GBC follows the *resolved shape*, not the folder.
- **Preset pick** sets colour **and** finish and keeps a non-auto outline. **Auto** keeps a non-auto outline
  (`smapp/studio.rs:301-329`).
  - Contrast with Cart Studio, where Automatic also clears the outline (`csw/web/editor.js:305-308`).
  - Rec: follow the device.
- **Shell defaults by header** (`smui/shell.rs:24-82`):

  | Cart | Default shell |
  |---|---|
  | GBA | `35353a` solid, with an exact GBA table for special carts |
  | GBA Video (family 'M') | `c6c6c9` |
  | Original GB | `9a978f` |
  | Dual-mode | `333031` |
  | Colour-only clear | `7c7a8a` translucent |
  | Other GB codes | titled table |

- **Display names** (`smapp/studio_view.rs:141-205`):
  - Shell: "Automatic", the preset name, or "Custom".
  - Rows: as in §2.1.
- **Never replaces an existing label** without the user choosing it. "Online labels: Off" points to Cart Studio
  (`sm/README.md:240-243`).
- **Text label** is written at device box size, 264×136 or 223×199 (`smapp/make.rs:94-97`).
  - The path is `Labels/<SYS>/<stem>.png` (`smapp/make.rs:99-103`).
  - A recoloured text label is saved on close (`smapp/studio_ui.rs:401-417`).

---

## 3. The slot default palette

**Defined in** `sl/crates/slot-ui/src/shell.rs:228-278` (`shell_presets()`).
- The slot-mini copy is at `smui/shell.rs:231-281`; only its imports differ.
- Cart Studio builds against slot `30777d0`, where the palette is identical.

Each preset is `(name, Shell{colour, finish})`. Definition order:

| # | Name | Hex | Finish |
|---|---|---|---|
| 1 | Game Boy grey | `9a978f` | solid |
| 2 | Game Boy black | `333031` | solid |
| 3 | Game Boy Color clear | `7c7a8a` | clear |
| 4 | Advance charcoal | `35353a` | solid |
| 5 | Advance Video grey | `c6c6c9` | solid |
| 6 | Pokémon Ruby | `c2332e` | clear |
| 7 | Pokémon Sapphire | `2f5cc0` | clear |
| 8 | Pokémon Emerald | `399c3c` | clear |
| 9 | Pokémon FireRed | `d85224` | solid |
| 10 | Pokémon LeafGreen | `63b044` | solid |
| 11 | Boktai clear | `d9dbd8` | clear |
| 12 | Drill Dozer red | `a9513b` | solid |
| 13 | Yoshi green | `2f8f4e` | solid |
| 14 | WarioWare smoke | `5f6264` | clear |
| 15 | Made in Wario white | `eceee8` | solid |
| 16 | Pokémon Gold | `b38b3a` | solid |
| 17 | Pokémon Silver | `a9aaa7` | solid |
| 18 | Pokémon Crystal | `86b9bf` | glitter |
| 19 | Kirby pink | `ec94b4` | clear |
| 20 | Command Master turquoise | `1f9fb6` | clear |
| 21 | Chee-Chai Alien orange | `f0a95e` | clear |
| 22 | Pinball yellow | `e2b413` | solid |
| 23 | Pokémon Red | `c0282c` | solid |
| 24 | Pokémon Blue | `2b3a88` | solid |
| 25 | Pokémon Yellow | `e9a826` | solid |

**Displayed order** (both studios): `arranged()` in `sl/crates/slot-ui/src/palette.rs:30-66`, mirrored by
`csw/web/palette.js:17-23` and tested in `csw/web/palette.test.mjs:7-23`.
- A colour is a **neutral** if its chroma is below 24. Neutrals are sorted light → dark.
- Other colours are sorted by hue, with hue ≥ 350° wrapping to negative so deep reds lead.

| Group | Order |
|---|---|
| Neutrals | Made in Wario white, Boktai clear, Advance Video grey, Pokémon Silver, Game Boy grey, Game Boy Color clear, WarioWare smoke, Advance charcoal, Game Boy black |
| Colours | Pokémon Red, Pokémon Ruby, Drill Dozer red, Pokémon FireRed, Chee-Chai Alien orange, Pokémon Yellow, Pokémon Gold, Pinball yellow, Pokémon LeafGreen, Pokémon Emerald, Yoshi green, Pokémon Crystal, Command Master turquoise, Pokémon Sapphire, Pokémon Blue, Kirby pink |

Rec: depend on, or port, `shell_presets()` and `arranged()` verbatim, and test the order against
`csw/web/palette.test.mjs`. Show Automatic and Custom first, as the device does.

---

## 4. Crop and label-fit behaviour (verified)

### 4.1 What the references do

- **Fit is cover, never contain.** `cover_rgba` scales by `max(w/sw, h/sh)`, centres the overflow and box-averages
  (`smui/art.rs:18-39`).
- `cart_face` calls `art::cover(path, lw, lh)` with the label box size (`smui/cart.rs:215-219`).
- The label is alpha-blended onto the face (`smui/cart.rs:689-706`).
- **Device label boxes** on the 360×212 cart:

  | Box | Position | Size | Aspect | Source |
  |---|---|---|---|---|
  | GBA | x48 y50 | 264×136 | 1.941:1 | `smui/cart.rs:36-39` |
  | GB | 44, 95 | 223×199 | 1.1206:1 | `smui/cart.rs:41-44` |
  | GBC | 45, 110 | 223×199 | 1.1206:1 | `smui/cart.rs:49-52` |

  These confirm the brief's 1.94:1 and 1.12:1 (`sm/README.md:229-230`).

- **Label files written by the studios** (`Label::full`) are cover-fitted to **1280×661** (GBA) or **1024×901**
  (GB/GBC) (`smui/house_label.rs:18-29,396-416`).
  - Alpha is premultiplied onto **black** and the PNG is written as RGB (`smui/house_label.rs:450`).
  - Logo labels also get a `slot-label` tEXt chunk.
- **Pan and zoom:** none in either reference.
- **The three sources disagree** on suggested sizes:

  | Source | GBA | GB/GBC | Exact box aspect? |
  |---|---|---|---|
  | House files | 1280×661 = 1.936 | 1024×901 = 1.137 | no |
  | slot docs (`sl/site/docs/guide/customizing.md:9-13`) | 1280×661 | 1024×914 | GB/GBC only |
  | Cart Studio help (`csw/web/studio.js:1030-1047`) | 1280×659 | 1024×914 | yes, both |

  Because the device cover-fits again, a 1024×901 file loses about 7 px from each side, and a 1280×661 file loses
  about 1 px top and bottom.

### 4.2 Recommendation for our crop UI (§5.3, §5.5)

1. **Frame aspect** = the device box aspect: 264:136 for GBA, 223:199 for GB/GBC.
   - For GB/GBC the frame aspect is the same for both shapes, but the box *position* differs.
   - So the frame aspect does not depend on shape. Only the preview does.
2. **Default** = cover and centre: zoom 1.0 is the cover scale and pan is (0, 0). Identical to slot today.
3. **Zoom range** = 1.0× (cover) to 4× of cover, in 1% steps. Below cover (contain) is **OUT** for v1, because gaps
   would flatten to black on export (`smui/house_label.rs:396-416`).
4. **Pan** = clamped so the frame always stays inside the image. Store it as normalised centre (0–1) so it survives
   replacing a label.
5. **Bake** the crop to an **exact box-aspect** PNG so slot-mini's second cover is a no-op:
   - 1280×659 (GBA) and 1024×914 (GB/GBC), as Cart Studio's help computes.
   - Alternatively, use the house sizes and pre-compensate. **Lead/renderer agent to decide and record in
     DECISIONS.md.**
   - Either way, import → export must be stable (§5.5 round-trip). An untouched imported label must be exported
     **byte-for-byte as imported**, not re-encoded.
6. Keyboard controls: arrows pan, Shift+arrows pan faster, +/− zoom, 0 resets the crop.

---

## 5. Empty states, errors and notices to copy in spirit

- **One status line per cart** while work happens: reading, looking up, loading. Show the result as a source badge
  (`csw/web/studio.js:301-308`).
- **Folder problems say what to select instead**: the card root, or the platform folders
  (`csw/web/card.js:87-93`). We need versions for:
  - a plain folder with no ROMs;
  - an Onion root;
  - a slot card with loose ROMs;
  - zipped ROMs ("not supported yet", §5.1).
- **A banner with Retry and Copy log** for recoverable failures, and one fatal "reload" message
  (`csw/web/studio.js:49,583-608`).
- **Online disabled with one line**. The device's are short and calm (`smapp/studio_ui.rs:115-116`,
  `smapp/studio_view.rs:509-511`):
  - "Label Printer needs Wi-Fi";
  - "No Connection" / "No New Labels" / "No Art Found";
  - a pointer to where else to get labels.

  Ours: "Online labels are off: set an art host in Settings."
- **Tile-level retry**: "Couldn't load. Click to try again" (`csw/web/editor.js:114-140`).
- **Unreadable upload**: "<name> is not an image this studio can read" (`csw/web/studio.js:470`).
- **Ask before filling**, with counts: "N carts have no label yet". Only unlabelled carts are touched
  (`csw/web/label-choice.js`, `csw/web/label-choice.test.mjs:60-97`).
- **Dismissible notice that remembers**, safe when storage is blocked (`csw/web/notice.js`).
- **After a zip download**, a short OS-specific "copy this to your card" guide (`csw/web/studio.js:971-1003`).

---

## 6. Checklist (by priority)

### P0: core editor (brief §5.3, §8)
- [ ] Grid of live thumbnails. Cards are focusable and show stem, system and a source badge
      (imported/edited/online/default). (§5.3, §5.2)
- [ ] Filter by system (chips) plus a text filter. Sort by name (default platform→stem), system, source, and
      edited-first. (§5.3)
- [ ] Selection: per-card checkbox, shift-click range, select all / none / filtered, and a visible count.
      (§5.3)
- [ ] Keyboard grid: arrows move, Space toggles selection, Shift+arrow extends, Ctrl/⌘+A selects all
      (filtered), Enter opens the editor, Esc closes. (§8)
- [ ] Shell colour:
  - [ ] "Automatic (from header)" first, then the 25 presets in `arranged()` order with name tooltips, then a
        custom picker **and** a hex input. (§5.3; §3 here)
  - [ ] A preset sets colour and finish and keeps the shape. Custom and hex change only the colour. Automatic
        keeps a non-auto shape, as the device does. (§5.3)
- [ ] Finish: Solid / Clear / Glitter segmented control, always enabled. (§5.3)
- [ ] Shape: Auto / Notched / Rounded, GB and GBC only. The preview moves the label box with it. (§5.3)
- [ ] Large 1000×1000 live preview on a checkerboard, updated within a frame during drags. (§5.3, §8)
- [ ] Persist every edit in IndexedDB. Offer "Reset this cart" and "Reset all" (with a confirm). (§5.3)

### P0: label (brief §5.3, §5.4)
- [ ] Replace: file picker plus drag-and-drop onto the card or preview. Unreadable files give a one-line error.
      (§5.3)
- [ ] Crop:
  - [ ] Box-aspect frame; default cover and centre. (§5.3; §4.2 here)
  - [ ] Zoom 1×–4×; pan clamped; reset crop.
  - [ ] Keyboard: arrows, +/−, 0. (§8)
- [ ] Reset to imported, shown only when an imported label exists. (§5.3)
- [ ] Use text label. (§5.3; device `smapp/make.rs:94-97`)
- [ ] Clear label. (§5.3; define what it renders, see the open questions below)
- [ ] Fetch online:
  - [ ] Per cart, and "Fetch missing for selected".
  - [ ] Never replaces an imported or uploaded label without a confirm.
  - [ ] Disabled with a one-line reason when no host is set. (§5.4)

### P1: bulk, export, settings (brief §5.3, §5.4, §5.5)
- [ ] Bulk edit for the selection: shell colour, finish, shape (GB/GBC carts only, the rest skipped with a count),
      and reset. (§5.3)
- [ ] Download one cart: `<stem>.png`. Download selected: a zip with per-system folders and progress. (§5.5)
- [ ] `Labels/` zip export:
  - [ ] Changed labels baked at box aspect.
  - [ ] `cart_shell.txt` merged per `set_line`, with `auto` written for reset carts.
  - [ ] Progress, and a list of failures. (§5.5)
- [ ] Settings: art host field, a "test" action, and status. Persisted. (§5.4)
- [ ] Banner with Retry and Copy log. Fatal reload message. Folder-layout errors naming what to select. (§5.1)

### P2: polish (not in the brief; recommended IN)
- [ ] Per-cart undo/redo:
  - [ ] Ctrl/⌘+Z, Shift+Ctrl/⌘+Z, Ctrl/⌘+Y.
  - [ ] A drag is one step; a bulk edit is one step.
  - [ ] Esc closes popovers before the editor; shortcuts are ignored in text inputs.
      (`csw/web/editor.js:17-37,331-344`)
- [ ] "Revert" to when the editor was opened, itself undoable. (`csw/web/history.js`)
- [ ] An OS-specific "copy to your card" guide after the `Labels/` zip download. (`csw/web/studio.js:971-1003`)
- [ ] A dismissible first-run notice that remembers dismissal. (`csw/web/notice.js`)
- [ ] A help dialog with the label sizes table. (`csw/web/studio.js:1030-1047`)

### OUT (with reason)
- Logo-only labels, custom logos, and logo background colour: not in the brief.
- Manual game-database match: the brief keys online labels only by CRC.
- Direct write to the SD card and the eject reminder: brief §9.
- Contain (zoom below cover): exports flatten transparency onto black.
- Handwritten marker labels (slot only): device-only feature.

### Open questions for the lead
- Is the export size 1280×659 / 1024×914 (exact box aspect) or the house sizes 1280×661 / 1024×901? (§4.1)
- What does "Clear label" render?
  - On the device, an artless cart wears a **text label** (`smapp/studio.rs:123-157`).
  - So "clear" may equal "text label" unless we draw a blank label.
- Should a GB/GBC crop be stored per shape, since the box moves between Notched and Rounded? The aspect is the same,
  so one crop is probably enough.
