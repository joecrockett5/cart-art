# 02 — Vector masters: how slot-mini's cart templates are made, and how to make them at 1000 px

Scope: brief §5.6 ("rasterise slot's SVG masters at high resolution at build time"). This report traces every
cart-related PNG in `reference/slot-mini/assets` back to its source and proposes `crates/cart-templates`.
Submodule commits: slot `07c4a33`, slot-mini `57fa101`, cart-studio-web `2ea681d` (`git submodule status`).
All paths are relative to the repo root. `file:N` means line N.

## 0. Headline finding (read this first)

**Only the three silhouette masks come from the SVGs.** `gba_cart.png`, `gb_cart.png` and `gbc_cart.png` are plain
white SVG rasterisations. All the textured art is hand-painted raster art with no vector master in any of the three
reference repos. That covers the neutral and clear shells, the interiors, the boards and the chips. Building
`raster_templates.rs` reproduces the three masks byte for byte. It does not reproduce any of the painted art.
`raster_templates.rs` only makes flat "size templates" that slot does not load.

Evidence:

- slot says it in code: `// Shells are hand drawn. There is no Game Boy clear file yet, so a clear Game Boy pak uses
  the neutral shell at 80%.` (reference/slot/crates/slot-ui/src/bitmaps.rs:325-326; copied unchanged into
  reference/slot-mini/crates/slot-mini-ui/src/bitmaps.rs:233-234).
- `raster_templates.rs` line 1: `//! Rasterise the original SVGs. Slot loads the pictures in the repo's assets/ folder,
  not this output.` (reference/slot/crates/slot-ui/examples/raster_templates.rs:1). Its comments call the interiors
  "Size template only. The live interior is assets/gba_interior.png." (raster_templates.rs:85) and say "assets/gb_board.png
  is the pak PCB, edited by hand. Do not overwrite it." (raster_templates.rs:93).
- All of these PNGs arrived in one slot commit, `bd2fb8a` (2026-10-13): "Draw the slot, carts and shelf from handmade
  art …". That commit also added `raster_templates.rs` and `tools/fit_bitmaps.py` (`git -C reference/slot show --stat
  bd2fb8a`). The two later files `gb_board_empty.png` and `gb_chip.png` came in `57e3c1b`.
- The painted PNGs carry image-editor chunks: gAMA 0.45455, an sRGB IEC61966-2.1 iCCP profile, cHRM and 72-dpi pHYs.
  The SVG-derived masks carry none. They were written by the `png` crate (`write_png`, raster_templates.rs:217-223).
  I checked this with PIL `Image.info`.
- Credit: "The incredible skeuomorphic art is the work of [Markus](https://github.com/MarkusMaribu)"
  (reference/slot/README.md:90). slot-mini repeats it (reference/slot-mini/README.md:492), and so does cart-studio-web
  ("Realistic cartridge artwork by Markus (MarkusMaribu)", reference/cart-studio-web/assets/advance/NOTICE.md).
- The "clear" PNGs are byte-identical copies of the neutral ones. Both `gba_clear.png` and `gba_neutral.png` have
  sha256 `9cb83dc6…`. Both `gbc_clear.png` and `gbc_neutral.png` have `5244d369…`. A clear cart differs only through
  `CLEAR_ALPHA` = 204 (80%) in `shell_face_of` (reference/slot-mini/crates/slot-mini-ui/src/cart.rs:553, :576-).

**Consequence for brief §5.6:** "Rasterise slot's SVG masters … ≥ 1000 px" works for the outline and silhouette clip.
It does not work for the shell texture, the embossed console lettering, the bevel around the label well, the
interiors or the boards. Section 4.3 lists options. One of them needs a maintainer decision because the brief forbids
upscaling.

## 1. Template → source → pipeline table

Device sizes come from reference/slot-mini/crates/slot-mini-ui/src/bitmaps.rs:19-34. Every template is loaded through
`load()` (bitmaps.rs:58-72). `load()` decodes the PNG. If the height matches and the source is wider, it crops the
centre. If the size differs in any other way, it scales by **nearest neighbour** (`scale`, bitmaps.rs:108-). Last, it
runs `bleed()` (bitmaps.rs:74-), which copies an opaque 4-neighbour's RGB into each fully transparent pixel and keeps
alpha 0. So the port must pass the scaled `(w, h)` into its loader. Otherwise slot-mini's code would nearest-neighbour
a 3× template back down to device size.

| Device PNG (slot-mini/assets) | Size | Source | Pipeline (exact parameters) | Reproducible from SVG? | Used for (slot-mini-ui) |
|---|---|---|---|---|---|
| `gba_cart.png` | 360×212 | `reference/slot/crates/slot-ui/assets/cart.svg` (one path, `fill="#fff"`, `viewBox="0 0 240 141"`, no width/height) | `render(cart.svg, 360, 212)` (raster_templates.rs:22-27): `usvg::Tree::from_str(svg, &Options::default())`; `Pixmap::new(w,h)`; `Transform::from_scale(w/240, h/141)` = **(1.5, 1.503546)**, a non-uniform scale; `resvg::render`; then un-premultiply each pixel with 0<a<255: `c = min(255, (c*255 + a/2)/a)` (raster_templates.rs:159-177); written RGBA8 by `png` 0.17 (raster_templates.rs:217-223). RGB is white wherever a>0. | **Yes, byte-identical** (§2) | Alpha channel only, as the silhouette and clip mask: `silhouette()` → `cart_mask()` (silhouette.rs:17-39); `clip_to_silhouette` multiplies face alpha by it (cart.rs:319-). Also `Spec.paint` (cart.rs:150-) |
| `gb_cart.png` | 312×337 | `gb_cart.svg` (`viewBox="0 0 240 259"`) | `render(gb_cart.svg, 312, 337)`, scale **(1.3, 1.301158)** (raster_templates.rs:28) | **Yes, byte-identical** | Notched pak mask (`gb_cart_mask(Notched)`) |
| `gbc_cart.png` | 312×337 | `gbc_cart.svg` (`viewBox="0 0 240 259"`) | Same render, then the **edge fix**: for `y in 30..337`, `x in 0..312`, copy the GB render's alpha into the GBC render (`gbc[i+3] = gb[i+3]`) so the shared body below the shoulder antialiases the same way (raster_templates.rs:29-37). With resvg 0.48.1 this changes **0 pixels** at 1×, 2×, 3× and 4× (§2). It dates from the `svgpathtools` polygoniser in `tools/fit_bitmaps.py:196-203`. | **Yes, byte-identical** | Rounded pak mask |
| `gba_neutral.png` | 360×212 | **Hand-painted raster** | None. `raster_templates.rs` writes `shells/gba_neutral.png` from `slot_ui::neutral_shell(Mould::Gba, false)` (raster_templates.rs:109-121). That is a procedural stand-in: flat 50% grey, `shade_of` taken from the mask's luma (flat white, so no shading), `LABEL_WELL` #8d8d90 box, "GAME BOY ADVANCE" in `label.ttf` at `0.72·w` (reference/slot/crates/slot-ui/src/cart.rs:449-597). It looks nothing like the asset (§2). | **No** | `shell_asset(Gba, false)` → `shell_face_of` (overlay with the game's colour, outside the label box only) |
| `gba_clear.png` | 360×212 | Byte copy of `gba_neutral.png` | `neutral_shell(Gba, true)` in raster_templates.rs would add a 5 px rim at grey −28 and a diagonal sheen at +24 (cart.rs:500-514). The shipped file has neither. | **No** | `shell_asset(Gba, true)` at alpha ×204/255 |
| `gb_neutral.png` | 312×337 | **Hand-painted** ("Nintendo GAME BOY™" plate, side ridges, arrow) | As above, procedural stand-in only | **No** | `shell_asset(Notched, *)`. Also the clear GB shell, because `GB_CLEAR_PNG` points at `gb_neutral.png` (bitmaps.rs:239) |
| `gbc_neutral.png`, `gbc_clear.png` (identical) | 312×337 | **Hand-painted** ("GAME BOY COLOR" plate) | As above | **No** | `shell_asset(Rounded, *)` |
| `gba_interior.png` | 360×212 | **Hand-painted** (inside of the back shell) | raster_templates.rs:87-92 writes a stand-in: `board.svg` recoloured (`#ff00ff`→`#35353a`, `#800080`→shade 0.62, `#400040`→shade 0.35; raster_templates.rs:9, 135-153) at 360×212. Its viewBox is **240×135**, so the scale is (1.5, 1.5704). | **No** | `cart_interior()` for clear GBA carts: overlay with the colour, alpha ×204 (cart.rs:233-) |
| `gb_interior.png`, `gbc_interior.png` | 312×337 | **Hand-painted** (two separate files) | raster_templates.rs:94-107 writes a stand-in: the PCB part of board.svg (`with_viewBox "16 26 208 98"`) rendered into rect (24,24)-(289,337) and masked by `union_alpha(gb_mask, gbc_mask)`. It has no GBC variant. | **No** | `cart_interior()` for clear GB/GBC: alpha × the pak mask, overlay, ×204 (cart.rs:233-) |
| `board.png` | 360×212 | **Hand-painted PCB** ("2026 Slot.") | raster_templates.rs:41-42 renders the recoloured `board.svg` at 360×212 as a stand-in | **No** | `cart_backing(None)` for clear GBA carts, drawn into `board_in()` (board.rs:93, :432); also `board_face` (board.rs:57) |
| `gb_board.png` | 312×337 | **Hand-painted** ("edited by hand", raster_templates.rs:93) | Not generated at all | **No** | `cart_backing(Some(_))` → `gb_backing` (alpha × pak mask) (cart.rs:264-283) |
| `gb_board_empty.png` | 312×337 | **Hand-painted** (gb_board with the two chips replaced by empty sockets, which differ in bbox x 64..258, y 159..269) | Not generated | **No** | Core-picker board view only (board.rs:90) |
| `gb_chip.png` | 59×92 | **Hand-painted** | Not generated | **No** | Core-picker board view only |
| `chip.png` | 59×41 | **Hand-painted** | raster_templates.rs:49 renders `chip.svg` (`viewBox 0 0 38 26.8`, width/height 38×26.8) at 59×41 as a stand-in: scale (1.5526, 1.5299) | **No** (max alpha diff 191) | Core-picker board view (board.rs:508-513) |
| `socket.png` | 64×46 | `socket.svg` | `render(socket.svg, 64, 46)` (raster_templates.rs:43-48) | **Yes, byte-identical** | Core-picker board view (board.rs:498) |

Which template feeds which step in slot-mini, in brief:

- `cart_face_with` = `shell_face` (neutral/clear PNG overlaid with the game colour, label box left grey and opaque)
  → `paste_label` → `clip_to_silhouette` (× `*_cart.png` alpha).
- For clear carts the shelf and studio first draw `cart_interior` (interior PNG) and then `cart_backing` (board PNG) under
  the face. Studio: reference/slot-mini/crates/slot-mini/src/studio_ui.rs:1136-1157. Shelf:
  reference/slot-mini/crates/slot-mini/src/faces.rs:257-258.
- `chip.png`, `socket.png`, `gb_chip.png` and `gb_board_empty.png` belong only to the core-picker board view. They are
  not needed for a cart-art export.

Historical note: before `bd2fb8a`, slot drew carts procedurally at runtime. It rasterised `cart.svg`, `*_detail.svg`
(ridges, cuts and the lettering plate, drawn as white and black offset copies for highlight and shadow), a distance
"depth map" rim, and embossed `lettering_*.png` (`git -C reference/slot show
bd2fb8a^:crates/slot-ui/src/silhouette.rs`). That is why `*_detail.svg` and `lettering_*.png` still exist. Nothing
references them now except `examples/lettering.rs`. That example renders the lettering from macOS system fonts
(`/System/Library/Fonts/Supplemental/GillSans.ttc`, `Futura.ttc`; reference/slot/crates/slot-ui/examples/lettering.rs:5-6),
which are not redistributable. The lettering PNGs are rasters at viewBox size (240×141 and 240×259), not vectors.

## 2. Does the pipeline reproduce slot-mini's PNGs? (tried)

`raster_templates.rs` writes to `root.join("../../templates")`, which is `reference/slot/templates/`, inside the
submodule (raster_templates.rs:12-15). It takes no arguments. So I did **not** run it in place. Instead I built a scratch
crate outside the repo whose `main.rs` is the example verbatim except for two lines (assets path and output dir from
argv). It depends on `slot-ui` by path and starts from slot's `Cargo.lock`, so the versions match: resvg/usvg 0.48.1,
tiny-skia 0.12.0, png 0.17.16. `reference/slot` stayed clean (`git status` empty before and after).

```sh
S=$SCRATCH            # any dir outside the repo
mkdir -p $S/rt/src && cp reference/slot/Cargo.lock $S/rt/
# Cargo.toml: [dependencies] slot-ui = { path = "<repo>/reference/slot/crates/slot-ui" },
#   resvg = { version = "=0.48.1", default-features = false }, usvg = "=0.48.1" (same), png = "0.17"; plus empty [workspace]
sed -e 's|PathBuf::from(env!("CARGO_MANIFEST_DIR"))|PathBuf::from("<repo>/reference/slot/crates/slot-ui")|' \
    -e 's|root.join("../../templates")|PathBuf::from(std::env::args().nth(1).expect("out dir"))|' \
    reference/slot/crates/slot-ui/examples/raster_templates.rs > $S/rt/src/main.rs
cd $S/rt && RUSTUP_TOOLCHAIN=stable CARGO_TARGET_DIR=$S/rt-target cargo build --release   # rustc 1.97.0, 24 s
$S/rt-target/release/rt-scratch $S/out
```

I compared the output with `reference/slot-mini/assets` using PIL 13.0.0 and numpy. "rgb" is the max channel
difference where both images have a>0.

| Generated | vs device | bytes | alpha max / #px≠ | rgb max / #px≠ |
|---|---|---|---|---|
| gba_cart.png | gba_cart.png | **identical** | 0 / 0 | 0 / 0 |
| gb_cart.png | gb_cart.png | **identical** | 0 / 0 | 0 / 0 |
| gbc_cart.png | gbc_cart.png | **identical** | 0 / 0 | 0 / 0 |
| socket.png | socket.png | **identical** | 0 / 0 | 0 / 0 |
| chip.png | chip.png | differ | 191 / 333 | 183 / 2275 |
| board.png | board.png | differ | 255 / 18869 | 225 / 57669 |
| gba_interior.png | gba_interior.png | differ | 255 / 604 | 138 / 73020 |
| gb_interior.png | gb_interior.png / gbc_interior.png | differ | 255 / 15144 / 16169 | 189 / 82841 |
| shells/gba_neutral.png | gba_neutral.png | differ | 64 / 413 | 74 / 70977 |
| shells/gb_neutral.png | gb_neutral.png | differ | 255 / 2369 | 96 / 94374 |
| shells/gbc_neutral.png | gbc_neutral.png | differ | 255 / 1692 | 56 / 95440 |
| shells/gba_clear.png, gbc_clear.png | *_clear.png | differ | 64 / 413; 255 / 1692 | 98; 65 |

The procedural shells are far from the painted ones on the plastic, that is, opaque pixels outside the label box:
mean |Δ| = 14.7 (GBA), 10.9 (GB) and 15.0 (GBC) grey levels, with p95 of 41-54. The painted plastic is textured
(std 15-21 levels around a mean of 121-128). The procedural plastic is flat 128.

Side findings:

- The painted shells have their **own** alpha outline, slightly inside the SVG mask. Their opaque bbox is x 10..301 for
  `gb_neutral` and x 8..303 for `gbc_neutral`, while the mask is x 8..303. Up to 2240 mask-opaque pixels are
  transparent in the shell. The final face alpha is shell alpha × mask alpha, because `shell_face_of` keeps the asset's
  alpha and `clip_to_silhouette` then multiplies (cart.rs:576-, :319-). So a high-res shell must carry its own
  outline. The SVG mask alone is not the whole story.
- Hi-res masks downscaled back to device size (k×k box average of alpha, rounded) differ from the device masks only on
  the 1 px antialiased edge columns:

  | k | GBA max / #px | GB max / #px | GBC max / #px |
  |---|---|---|---|
  | 1 | 0 / 0 (bytes identical) | 0 / 0 | 0 / 0 |
  | 2 | 32 / 93 | 24 / 33 | 20 / 77 |
  | 3 | 22 / 111 | 25 / 686 | 21 / 710 |
  | 4 | 16 / 111 | 26 / 707 | 22 / 718 |

  The cause is tiny-skia's quantised AA coverage, not geometry. The GB left edge sits at x = 6.5·1.3 = 8.45, so true
  coverage of pixel 8 is 0.55 (alpha 140). The device mask has **128**. At 3× tiny-skia gives 0/192/255, which box
  back to 149. The device masks are therefore not exact coverage either. **Tolerance for the mask check: alpha
  |Δ| ≤ 32 on the antialiased edge only, and 0 everywhere else.**
- Rendering all three masks at 3× takes 16 ms. At 4× it takes 21 ms.

## 3. Cart geometry in SVG units, and the scale to ≥ 1000 px

Device size is fixed by the "seated" proportions: `CART_H = (360·141 + 120)/240 = 212` and
`GB_CART_H = (312·259 + 120)/240 = 337` (reference/slot-mini/crates/slot-mini-ui/src/cart.rs:17, :21, :180-182). These
match the viewBoxes, 240×141 and 240×259, but because of rounding the device raster is slightly non-uniform:
sx = 1.5 and sy = 1.503546 for GBA; sx = 1.3 and sy = 1.301158 for GB and GBC.

**Outlines** (each is a single closed path; no strokes, text or transforms):

- **GBA** (`cart.svg`). The shoulder spans the full width, x 0..240, for y 0..28.89. The top corners are chamfered
  polylines approximating a radius of about 11 (from (0, 11.85) to (10.72, 0)). The shoulder's lower corners are about
  3.9 wide and end at y 28.89. The body is x 6.49..233.50 for y 28.89..141, with bottom corners of about 4.6×4.3. In
  device pixels the shoulder is 43.4 px tall and the body is inset 9.7 px on each side.
- **GB notched** (`gb_cart.svg`). Left edge x 6.5. The top edge is y 0 from x 9.8 to 208.9, with a top-left corner
  arc of 3.3×2.4. The **notch** is the cut-out x 213.1..233.5, y 0..11.5: an arc of 4.2×4 down to (213.1, 4), a
  vertical to y 10.7, a 0.8 arc to (213.9, 11.5), a horizontal to x 228.7, then a 4.8×5 arc to (233.5, 16.5). The right
  edge is x 233.5 down to 255.6. The bottom corners are elliptical arcs of 4.3×3.4. The bottom is y 259. In device
  pixels the notch is x ≥ 277.0, y < 15.0.
- **GBC rounded** (`gbc_cart.svg`). x 6.5..233.5, y 0..259, with circular top corners of r 18 (23.4×23.4 px) and the
  same 4.3×3.4 bottom corners. Below y = 18 the GB and GBC outlines are the same lines. That is why the edge fix
  starts at row 30 > 18·1.3.
- **Board** (`board.svg`, used only by the stand-ins). Its viewBox is 240×**135**, not 141. Its cavity clip is the
  GBA path scaled (.955, .93) about the centre.

**Label recess.** No SVG defines it. The detail SVGs hold ridges, grooves, the arrow cut and the GB lettering plate
(the stadium shape from (57.2, 16) to (182.8, 64)), not the label well. The label box exists only as Rust constants
measured off the **painted** neutral PNGs (doc comments at cart.rs:23-24 and :45-47). I measured the painted wells
and they match the constants exactly. In `gb_neutral` and `gbc_neutral` the well is flat grey 119: x 44..266, y 95..293
for GB and x 45..267, y 110..308 for GBC. There is a 2 px dark bevel (97 and 104) above and to the left, and a light
bevel (180) below. The GBA well is textured, 110-122, with its bevel at x 45-46 and y 47-48.

| Mould | Constant (slot-mini cart.rs) | Device px (x0..x1, y0..y1, half-open) | SVG units (÷ sx, sy) | At 3× |
|---|---|---|---|---|
| GBA | `label_panel(w,h)` = (w·133+500)/1000, (h·236+500)/1000, (w·867+500)/1000, (h·877+500)/1000 (cart.rs:25-32) | 48..312, 50..186 → 264×136 | 32.0..208.0, 33.25..123.71 (fractions 0.133/0.236/0.867/0.877 of 240×141 → 31.92..208.08, 33.28..123.66) | `label_panel(1080,636)` = 144..936, 150..558 → 792×408, exactly 3× |
| GB notched | `GB_LABEL_X/Y/W/H` = 44, 95, 223, 199 (cart.rs:41-44) | 44..267, 95..294 | 33.85..205.38, 73.01..225.95 | 132..801, 285..882 → 669×597 |
| GBC rounded | `GBC_LABEL_X/Y/W/H` = 45, 110, 223, 199 (cart.rs:49-52) | 45..268, 110..309 | 34.62..206.15, 84.54..237.48 | 135..804, 330..927 → 669×597 |

The pre-`bd2fb8a` code had other label fractions: GBA 135/231/875/882 and GB 147/291/854/868 (`git show
bd2fb8a^:crates/slot-ui/src/cart.rs`, and `tools/fit_bitmaps.py:161-176`). Do not use them. The current GB and GBC
constants are absolute pixels, so at scale k they must become `k·44`, `k·95` and so on. They are not fractions.

**Scale factor.** Use **k = 3 × device size** for templates: GBA 1080×636, GB/GBC 936×**1011**.

- It is the smallest integer k for which every longer side is ≥ 1000. With k = 2 the sides are 720 and 674.
- It keeps every integer constant exact (label boxes, the row-30 fix becomes row 90, `CLEAR_RIM` and so on).
- It makes parity gate 2 a clean 3×3 box-downsample back to the device grid.

In SVG units the scale is sx = 4.5, sy = 4.510638 (GBA) and sx = 3.9, sy = 3.903475 (GB/GBC). Always derive the pixel
size as `k × device size`, not `k × viewBox`, so the device's slight non-uniformity is preserved.

For the ~900 px cart inside 1000×1000: GBA 900 px wide is 2.5× device (900×530). GB 900 px tall is 2.6706× device
(about 833×900). Compose at 3× and resample the finished face down with a premultiplied-alpha area or Lanczos filter.
Mask edges could instead be rasterised straight at 2.5× or 2.67×, but the painted art cannot, so one 3× pipeline is
simpler.

## 4. Plan: `crates/cart-templates`

### 4.1 Crate and dependencies

- A native-only crate in the workspace (`members = ["crates/*"]` already picks it up), split into lib and bin:
  - `lib`: `fn render_masks(slot_assets: &Path, k: u32) -> [Template; 3]`, where
    `Template { name, w, h, rgba: Vec<u8> }`.
  - `bin`: `cart-templates --slot reference/slot --out <dir> --scale 3 [--scale 1]`.
- Dependencies, matching reference/slot/Cargo.lock:
  - `resvg = { version = "=0.48.1", default-features = false }` (Cargo.lock:1970-1982)
  - `usvg = { version = "=0.48.1", default-features = false }` (Cargo.lock:2744-)
  - `png = "=0.17.16"` (Cargo.lock:1785-1786)
  - tiny-skia **0.12.0** comes through resvg (Cargo.lock:2545). Use `resvg::tiny_skia` and do **not** add a direct
    dependency. slot's lock also carries tiny-skia 0.11.4 for other crates, and a direct dependency risks
    duplicates.
  - `default-features = false` means no text and no system fonts. None of the SVGs need them (§5).
- Do **not** depend on `slot-ui`. It pulls in slot-gfx, slot-power, slot-input and slot-store. Its only relevant
  function is `neutral_shell`, and that does not produce the live art. Port `render_text` (raster_templates.rs:159-177,
  19 lines), the GB→GBC alpha copy (:32-37) and `write_png` (:217-223) with the GPL attribution header naming slot
  `07c4a33` and the file.
- Toolchain: our 1.97 works. slot pins 1.96 (reference/slot/rust-toolchain.toml); I built with 1.97 and the bytes
  were identical.

### 4.2 Steps per SVG-derived template

For each `(name, svg, W, H)` in `[("gba_cart", "cart.svg", 360, 212), ("gb_cart", "gb_cart.svg", 312, 337),
("gbc_cart", "gbc_cart.svg", 312, 337)]` and each scale k:

1. Read `reference/slot/crates/slot-ui/assets/<svg>`. Check its sha256 against a pinned list, so that a slot bump which
   changes geometry fails loudly.
2. `usvg::Tree::from_str(svg, &Options::default())`. Create a `Pixmap` of (k·W, k·H). Use
   `Transform::from_scale(k·W/vb_w, k·H/vb_h)` and `resvg::render`.
3. Un-premultiply each pixel with 0<a<255: `c = min(255, (c·255 + a/2)/a)`.
4. GBC only: for rows `y ≥ 30·k`, set the GBC alpha to the GB alpha. This is currently a no-op, so assert or log the
   count, but keep it for fidelity.
5. Write RGBA8 PNG `<name>@<k>x.png`. Optionally also write an 8-bit greyscale alpha-only `<name>_mask@<k>x.png`,
   because consumers use only the alpha (silhouette.rs:29-31). At 3× the RGBA files are 22-34 KB.

### 4.3 The painted templates (shells, interiors, boards): a decision is needed

No vector or high-resolution master exists in slot, slot-mini or cart-studio-web. I searched every
png/jpg/webp/svg/psd/kra/xcf/ai/pdf with a cart/shell/board/chip/gb/pak name. The only copies are the 360/312 px
device PNGs. cart-studio-web just embeds the same PNGs (reference/cart-studio-web/src/advance/assets.rs:5-22). The
options:

| Option | Fidelity to the device | Brief-compliant? | Cost |
|---|---|---|---|
| **A. Ask for the artist's source files** (layered originals at higher resolution). The maintainer must ask; brief §10 forbids us contacting anyone. | Best | Yes | Blocked on a person |
| **B. Hybrid:** SVG masks at 3× (crisp outline) × the painted shell resampled to 3× (Lanczos, offline, once, deterministic). The label box is overwritten by label art anyway, so only the plastic ring is resampled. | Round-trip to device: alpha max 34-46 (edge only, mean 0.24-0.39); RGB mean 0.4-0.6, p99 ≤ 4.1 levels (measured: Lanczos 3× → × 3× mask → 3×3 box → compare with device shell × device mask) | **No.** It upscales a device raster, which §5.6 forbids for the plastic texture and lettering | Small |
| **C. Procedural shells:** port `neutral_shell` scaled (3× SVG mask; label well ×3; "GAME BOY …" in `label.ttf` at 3× sizes; optional clear rim and sheen). This is what `raster_templates.rs` actually does. | Poor: mean |Δ| 11-15 levels, p95 41-54, different lettering and no texture | Yes | Medium |
| **D. Re-draw as vectors:** trace the painted shells (plate, ridges, arrow, well bevel, lettering) into new SVG masters and add procedural grain. A derivative of GPL art, so fine under GPL-3.0-or-later. | Good if done carefully | Yes | Large, manual |

My recommendation: decide A vs B with the maintainer, and treat C as the fallback. Whatever is chosen, gate 2's
tolerance must be set from measured numbers like the ones above. If B is chosen it must be recorded in
`docs/DECISIONS.md` as an explicit exception to §5.6. Whatever happens, the silhouette, mask and outline are crisp
vector output at 3×.

### 4.4 Where outputs go

- Do not commit them. `/web/public/templates/` is already git-ignored (`.gitignore`), so the bin can write there for
  static serving.
- If `cart-render` needs them embedded instead, make `cart-templates` a `[build-dependencies]` lib of
  `cart-render-wasm` (or of `cart-render`). Build scripts run natively even when the target is wasm32. Its `build.rs`
  writes into `$OUT_DIR` and the crate uses `include_bytes!(concat!(env!("OUT_DIR"), "/gba_cart@3x.png"))`. Emit
  `cargo:rerun-if-changed=` for the three SVGs.
- CI already checks out submodules (`.github/workflows/ci.yml:26, :47`; `pages.yml:25`).
- Option B's resampled shells, if chosen, are made once by a tool. They must be either generated deterministically in
  the same step (pin the resampler, for example our own Lanczos-3 in Rust, not PIL) or committed with provenance.
  Generating them is preferred.

### 4.5 Verification (tests in `cart-templates`)

1. **k = 1 byte or pixel parity.** Render at k = 1 and require the decoded RGBA to equal
   `reference/slot-mini/assets/{gba,gb,gbc}_cart.png` exactly. This is verified today: the bytes are identical too, but
   compare pixels so a png-crate bump does not break the test.
2. **k = 3 consistency.** Box-downsample the alpha by 3×3 and round. Require |Δalpha| = 0 wherever the device mask is
   0 or 255 and every 3×3 block is uniform, and |Δalpha| ≤ 32 elsewhere. The measured max is 25, on at most 718 edge
   pixels.
3. **Geometry pins.** The label boxes at 3× equal 3× the device constants. Exactly 0 pixels change in the GB→GBC
   copy (or log the count). SVG sha256 values are pinned.
4. Gate 2 (brief §5.6) then compares whole cart renders. Use the tolerances from §2 and §4.3 as the starting point.

## 5. Fonts, text and licence

- **No text in any SVG.** `grep -c "<text\|font"` returns 0 for all 15 SVGs in reference/slot/crates/slot-ui/assets.
  The only features beyond plain paths are `<pattern>` (chip, socket, board), `<filter feGaussianBlur>` and
  `<clipPath>` (board), and `<use href>` (detail SVGs). resvg 0.48.1 with `default-features = false` handles all of
  them. The three cart masks are single filled paths.
- Text on the device shells is **painted into the PNGs**: "GAME BOY ADVANCE", "Nintendo GAME BOY™" and
  "GAME BOY COLOR". These are Nintendo marks. cart-studio-web's README says "Game Boy is a trademark of Nintendo. Not
  affiliated with Nintendo." (reference/cart-studio-web/README.md). We should carry the same line.
- The procedural path (`neutral_shell`) uses `label.ttf` = Open Sans, OFL-1.1
  (reference/slot/crates/slot-ui/assets/label.ttf.OFL.txt:1; loaded at reference/slot/crates/slot-ui/src/text.rs:5, :13-15).
- **Licence:** slot has no separate art or SVG licence and no NOTICE. Its `licenses/` holds only third-party core,
  shader and bezel licences (`bezel-CC-BY-SA-4.0.txt`, which covers bezels, not carts). The repo is GPL-3.0
  (reference/slot/LICENSE). The workspace declares `license = "GPL-3.0-or-later"` (reference/slot/Cargo.toml:8).
  slot's README says "The Rust frontend, and the SVGs on slot-cfw.fyi, were put together by Claude"
  (reference/slot/README.md:82), and the painted art is credited to the artist (README.md:90).
- **For `docs/THIRD-PARTY.md`:** "cart SVG masters (cart.svg, gb_cart.svg, gbc_cart.svg) and the PNGs generated from
  them — slot @07c4a33, GPL-3.0-or-later". If any painted art is used, add "cartridge artwork by Markus
  (MarkusMaribu), via slot, GPL-3.0-or-later".

## 6. Other repos

- **slot-mini** took its assets by copying them from slot at `e66715d` (reference/slot-mini/CLAUDE.md:7; added in
  slot-mini `e712427` "Phase 3"; unused ones trimmed in `7928582`). It has no SVGs and no rasteriser; `render_svg` was
  removed: "no resvg on the device" (reference/slot-mini/crates/slot-mini-ui/src/art.rs:3). **All 41 PNGs in
  slot-mini/assets are sha256-identical to reference/slot/assets.** Between `e66715d` and slot HEAD `07c4a33`, none of
  the cart PNGs or cart SVGs changed (`git diff --stat e66715d HEAD`). slot's `cart.rs` and `bitmaps.rs` did change
  (+231 and +112 lines). The other researcher should check whether that affects the composition.
- **cart-studio-web** does not rasterise the SVGs. It compiles slot-ui's `bitmaps.rs`, `cart.rs` and others in place
  through `#[path]` (reference/cart-studio-web/src/lib.rs:8-32) with the device PNGs. It lists `resvg` and `usvg` 0.48
  (reference/cart-studio-web/Cargo.toml:17,19) because `house_label.rs` uses `resvg::tiny_skia`. Its
  `assets/advance/*_simple_mould.png` files are slot. advance's flat moulds at device size. Its `tools/` (harvest,
  look, verify and others) do not touch SVGs.
- **slot's `tools/fit_bitmaps.py`** is the older stand-in generator. It keyed photos from a local Windows path
  (`SRC = C:\Users\…`, fit_bitmaps.py:16), masked them with `svgpathtools` polygons at 8× and BOX-downsampled them
  (:33-49). `main()` exits immediately with "the live pictures are in assets/. This script does not write them" (:427-431).
  The source photos are not in the repo.

## Things the lead should verify

1. That the maintainer accepts §0: the 1000 px shells cannot come from SVGs. Choose an option from §4.3 before the
   renderer port depends on high-res shells.
2. The `clear == neutral` byte identity. slot's `neutral_shell` doc comment says the clear shell is "its own asset with
   a rim and a sheen" (reference/slot/crates/slot-ui/src/cart.rs:474-476), but the shipped files are copies. Do not invent a rim at 1000 px.
3. The painted shell alpha sits inside the SVG mask. Under options B, C or D, the face alpha at 3× still needs the
   painted (or redrawn) outline, or else the 1-2 px band at the GB/GBC sides will differ from the device.
