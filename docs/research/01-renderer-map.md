# 01 — Renderer map: slot-mini's cart-face pipeline

Research report for porting slot-mini's cart face into `crates/cart-render` (pure, scale-parameterised, wasm32),
with a pixel-identical parity gate against slot-mini at device scale (BRIEF §5.6 gate 1).

- slot-mini submodule: `57fa101` (2026-12-03). Its renderer files say they were copied from slot `e66715d`
  (for example `reference/slot-mini/crates/slot-mini-ui/src/cart.rs:1-4`).
- slot submodule: `07c4a33`. It has moved on since `e66715d` (see "Surprises" §S11).
- Every citation is `reference/<repo>/<path>:<line>`. Lines were checked against the files at these commits.
- Paths shortened in this report:
  - `ui/` = `reference/slot-mini/crates/slot-mini-ui/`
  - `store/` = `reference/slot-mini/crates/slot-mini-store/`
  - `gfx/` = `reference/slot-mini/crates/slot-mini-gfx/`
  - `app/` = `reference/slot-mini/crates/slot-mini/`
  - `assets/` = `reference/slot-mini/assets/`
- These are abbreviations only. The full form is always `reference/slot-mini/crates/...`.
- Out of scope here: the SVG masters and rasterising, file formats, the art service and the UI.

---

## 1. Entry points

### Public face functions

All of these are re-exported from `ui/src/lib.rs:57-63`.

| Function | Where | What it returns |
|---|---|---|
| `cart_face(cart: &Cart) -> CartFace` | `ui/src/cart.rs:215-219` | Reads `cart.label` from disk with `art::cover(path, lw, lh)`, then calls `cart_face_with`. Uses `std::fs`. |
| `cart_face_with(cart: &Cart, art: Option<Vec<u8>>) -> CartFace` | `ui/src/cart.rs:304-317` | **The function the parity gate compares against.** It takes the label as RGBA already sized `lw×lh`, or `None` for the generated text label. |
| `text_label(cart, colour) -> Vec<u8>` | `ui/src/cart.rs:300-302` | Only the generated text label (`lw×lh` RGBA). It is used by the app's label maker (`app/src/art/make.rs:94-96`). |
| `bare_face(cart) -> CartFace` | `ui/src/cart.rs:293-298` | Shell only. The label box is recoloured too, and there is no label. |
| `cart_interior(cart) -> CartFace` | `ui/src/cart.rs:233-260` | The back plastic of a clear or glitter cart. |
| `cart_backing(Option<GbShell>) -> CartFace` | `ui/src/cart.rs:264-273` (calls `gb_backing` at `:275-286`) | The circuit board drawn between the back plastic and the face. |
| `cart_shadow()` / `gb_cart_shadow(shell)` | `ui/src/cart.rs:199-213` | Black, with the mask as alpha. **Not a drop shadow** (see §2.10). |
| `shell_for(cart) -> Shell` | `ui/src/shell.rs:84-92` | The colour and finish. |
| `gb_shell_of(cart) -> Option<GbShell>` | `ui/src/cart.rs:115-127` | The outline (`None` means GBA). |
| `label_size(cart)` | `ui/src/cart.rs:288-291` | The label box `(lw, lh)`. |
| `label_rect(shell)` | `ui/src/cart.rs:129-141` | The label box as fractions of the face. |
| `is_clear(cart)` | `ui/src/cart.rs:221-223` | True when the finish is not Solid. |
| `shows_interior(cart)` | `ui/src/cart.rs:226-228` | The same as `is_clear`. |
| `label_text(cart)` | `ui/src/cart.rs:334-336` | The cleaned title. |
| `clean_label(stem)` | `ui/src/cart.rs:338-362` | The stem cleaning. |
| `label_colour(title)` | `ui/src/cart.rs:325-332` | The generated label's background colour. |

`CartFace` is `pub struct CartFace { pub rgba: Vec<u8>, pub w: u32, pub h: u32 }` (`ui/src/cart.rs:58-62`).

- The RGBA is **straight (not premultiplied) alpha**, row-major, `w*h*4` bytes.
- `w×h` is always the template size: 360×212 for GBA, 312×337 for GB/GBC (see §2.1).

### How the device calls it

- The face worker runs `prepare(&cart_face_with(&cart, label_art(root, &cart)), grid)` and, when
  `shows_interior`, `prepare(&cart_interior(&cart), grid)` (`app/src/faces.rs:257-258`).
- `prepare` keeps the full-size sprite and makes a copy scaled by `GRID_SCALE = 0.36` or `SIDE_SCALE = 0.78`, using
  `Sprite::resized` (`app/src/faces.rs:41-52`, `ui/src/grid.rs:20`, `ui/src/shelf.rs:19`).
- **So "device scale" means the `CartFace` at template size.** View scaling happens afterwards in gfx and is not
  part of the face.
- `label_art` (`app/src/label_cache.rs:74-132`) calls `cover(src, w, h)` on a cache miss (`:105`). On a hit it
  decodes an RGB-only lz4 cache and **forces alpha to 255** (`:282-300`; see §S5).

### Inputs `cart_face_with` reads from `Cart`

`Cart` is defined at `store/src/scan.rs:16-25`.

- `platform`: one of Gba, Gb, Gbc or Gbav (`store/src/platform.rs:10-16`). Gbav is GBA Video and behaves as GBA.
- `stem`: used for the text label only.
- `rom`: a **path**. GB/GBC headers, and the GBA code when `code` is empty, are read from this file through the
  process-global `header_index` cache (`store/src/header_index.rs:34-72`).
- `code`: the GBA game code, when already known.
- `shell: Option<ShellChoice>`: the user's outline, colour and finish (`store/src/cart_shell.rs:16-35`).
- `label` and `title` are **not** read by `cart_face_with`.

---

## 2. Pipeline in call order (`cart_face_with`)

```
cart_face_with(cart, art)                                  ui/src/cart.rs:304
  s = spec(shape_of(cart))                                 :305, shape_of :143-148, spec :150-178
        shape_of -> gb_shell_of(cart)                      :115-127  (reads GB header)
  shell = shell_for(cart)                                  ui/src/shell.rs:84-92 (reads headers)
  face = shell_face(&s, &shell)                            :306, :572-574 -> shell_face_of :576-633
        bitmaps::shell_asset(mould, clear)                 ui/src/bitmaps.rs:244-260 -> load :58-71
        per pixel: overlay recolour + alpha rule           :591-611, overlay :562-570
        glitter flecks                                     :612-627, fleck :635-641, lerp :643-649
  label = art  or  generated_label(&s, title, colour)      :307-313
        title = label_text(cart) = clean_label(stem)       :334-362
        colour = label_colour(title)                       :325-332, hsv_to_rgb :708-725
        generated_label                                    :651-678 -> text::fit_box / draw_centred
  paste_label(&s, &mut face, &label)                       :314, :689-706
  clip_to_silhouette(&s, &mut face)                        :315, :319-323
```

### 2.1 Geometry constants (`ui/src/cart.rs`)

```rust
pub const CART_W: u32 = 360;                                                        // :16
pub const CART_H: u32 = (CART_W * SEATED_H + SEATED_W / 2) / SEATED_W;              // :17  -> 212
pub const GB_CART_W: u32 = 312;                                                     // :19
pub const GB_CART_H: u32 = (GB_CART_W * GB_SEATED_H + SEATED_W / 2) / SEATED_W;     // :21  -> 337
pub const SEATED_W: u32 = 240;  const SEATED_H: u32 = 141;  const GB_SEATED_H: u32 = 259;   // :180-182
pub const fn label_panel(w: u32, h: u32) -> (u32, u32, u32, u32) {                  // :25-32
    ((w * 133 + 500) / 1000, (h * 236 + 500) / 1000, (w * 867 + 500) / 1000, (h * 877 + 500) / 1000) }
LABEL_X/Y/W/H = label_panel(CART_W, CART_H) -> (48, 50, 264, 136)                    // :36-39
pub const LABEL_WELL: [u8; 3] = [0x8d, 0x8d, 0x90];                                 // :34 (neutral_shell only)
GB_LABEL_X/Y/W/H  = 44, 95, 223, 199                                                // :41-44
GBC_LABEL_X/Y/W/H = 45, 110, 223, 199                                               // :49-52
const PAD: u32 = 10;  const MAX_LINES: usize = 3;  const MIN_PX: f32 = 10.0;        // :54-56
```

- `ui/src/bitmaps.rs:19-24` repeats the template sizes: GBA 360×212, GB 312×337, and `BOARD_W/H` equal to the GBA
  size.
- `spec()` (`ui/src/cart.rs:150-178`) builds a `Spec { w, h, label, mask, mould, paint }`. For GBA that is
  `CART_W×CART_H`, the GBA label, `cart_mask()`, `Mould::Gba` and `gba_cart()`.
- For `Gb(shell)` it is 312×337 with the GB label for Notched or the GBC label for Rounded, plus the mask, mould and
  paint for that outline.
- `paint` is used only by `neutral_shell` (`:436`, `:442`), not at runtime.

### 2.2 Templates and asset loading (`ui/src/bitmaps.rs`)

- Every template is embedded with `include_bytes!` (`:36-56`, `:235-240`). It is decoded once into a `OnceLock`
  by `load` (`:58-71`).

```rust
let (mut rgba, sw, sh) = decode_png_bytes(bytes).expect("a template png decodes");
if sh == h && sw > w { rgba = crop_centre(&rgba, sw, sh, w); }
else if (sw, sh) != (w, h) { rgba = scale(&rgba, sw, sh, w, h); }   // nearest: sy = y*sh/h, sx = x*sw/w  (:108-120)
bleed(&mut rgba, w, h);
```

- `bleed` (`:74-97`): for every pixel whose alpha is 0, it copies the RGB of the first neighbour with non-zero alpha.
  - It reads from a snapshot of the image taken before any change.
  - It tries the neighbours in the order `(1,0), (-1,0), (0,1), (0,-1)`.
  - Alpha stays 0.
- **Every shipped template is already exactly its target size**, so `crop_centre` and `scale` never run. Sizes were
  checked with PIL (§8). `bleed` always runs.
- The RGB under alpha 0 survives into `CartFace.rgba`, so a byte-exact gate must port `bleed` as well (§5.3).
- `shell_asset(mould, clear)` (`:244-260`) chooses one of these files (`:233-240`):

| mould | `clear == false` | `clear == true` |
|---|---|---|
| Gba | `assets/gba_neutral.png` | `assets/gba_clear.png` (byte-identical to `gba_neutral.png`) |
| Notched (GB) | `assets/gb_neutral.png` | `assets/gb_neutral.png` (comment at `:233-234`: "There is no Game Boy clear file yet") |
| Rounded (GBC) | `assets/gbc_neutral.png` | `assets/gbc_clear.png` (byte-identical to `gbc_neutral.png`) |

- Masks (`ui/src/silhouette.rs`): `cart_mask()` and `gb_cart_mask(shell)` (`:34-47`) are the **alpha channel** of
  `gba_cart()`, `gb_cart()` or `gbc_cart()` (`:17-32`). Those load `assets/gba_cart.png`, `gb_cart.png` and
  `gbc_cart.png` through `load`.

### 2.3 Recolour: `shell_face_of` (`ui/src/cart.rs:576-633`)

```rust
let clear = shell.finish != Finish::Solid;                 // :577  (Translucent AND Glitter are "clear")
let src = bitmaps::shell_asset(s.mould, clear);            // :578
// for every (x, y):
let on_label = !bare && (lx..lx + lw).contains(&x) && (ly..ly + lh).contains(&y);   // :593
if !on_label { for c in 0..3 { rgba[i + c] = overlay(rgba[i + c], shell.colour[c]); } }   // :595-599
let own = u32::from(rgba[i + 3]);
rgba[i + 3] = if on_label { 255 }
              else if clear { ((own * u32::from(CLEAR_ALPHA) + 127) / 255) as u8 }
              else { own as u8 };                                                      // :602-609
```

- On the label box the RGB is the template's own grey, unchanged, and alpha is forced to 255. This holds for clear
  shells too.
- Overlay is applied to every pixel off the label, **including pixels with alpha 0** (they carry the `bleed` RGB).

```rust
const CLEAR_ALPHA: u8 = 204;                               // :553  "80%"
const NEUTRAL: u8 = 128;                                   // :556
fn overlay(base: u8, colour: u8) -> u8 {                   // :562-570
    let (base, colour) = (i32::from(base), i32::from(colour));
    let out = if base >= i32::from(NEUTRAL) {
        colour + ((255 - colour) * (base - i32::from(NEUTRAL)) + 63) / 127
    } else {
        colour - (colour * (i32::from(NEUTRAL) - base) + 64) / i32::from(NEUTRAL)
    };
    out.clamp(0, 255) as u8
}
```

This is all integer maths and needs no floats. `hue.rs` is **not** part of the recolour; it serves the house label and
art matching.

### 2.4 Glitter (`ui/src/cart.rs:612-649`)

```rust
if shell.finish == Finish::Glitter {
    for y in 0..s.h { for x in 0..s.w {
        if !fleck(x, y) { continue; }
        let i = ((y * s.w + x) * 4) as usize;
        if rgba[i + 3] == 0 { continue; }
        let body = [rgba[i], rgba[i + 1], rgba[i + 2]];
        rgba[i..i + 3].copy_from_slice(&lerp(body, [0xff; 3], 100, 255));
        rgba[i + 3] = 255;
    } }
}
fn fleck(x: u32, y: u32) -> bool {
    let mut h = x.wrapping_mul(0x9e37_79b9) ^ y.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2c1b_3c6d);
    h ^= h >> 12;
    h.is_multiple_of(100)
}
fn lerp(a: [u8; 3], b: [u8; 3], num: u32, den: u32) -> [u8; 3] {   // truncating
    ... out[c] = ((a[c] as u32 * (den - num) + b[c] as u32 * num) / den) as u8; ...
}
```

- Glitter has no seed. It is a deterministic hash of the pixel's absolute `(x, y)`. Each hit is a single pixel.
- My count was 803 hits on the 360×212 grid, about 1.05%.
- Flecks are also stamped inside the label box. They survive only where the pasted label's alpha is below 255.
- Glitter is also "clear": it uses the clear asset at 204/255 alpha and shows the interior (§2.9).

### 2.5 Label text and colour (generated label only)

- **`clean_label`** (`ui/src/cart.rs:338-362`):
  1. Drop every character inside `(...)` or `[...]`, using a depth counter that saturates at 0.
  2. Split on Unicode whitespace and drop words that are exactly `"-"`.
  3. Join the rest with single spaces.
  4. If the result is empty, return the original `stem`.
- **`label_colour`** (`:325-332`): FNV-1a 64 over the UTF-8 bytes of the cleaned title, then
  `hsv_to_rgb((h % 360) as f32, 0.52, 0.74)`.
  - The offset basis is `0xcbf2_9ce4_8422_2325` and the prime is `0x0000_0100_0000_01b3`.
- **`hsv_to_rgb`** (`:708-725`) uses f32:
  - `c = v*s`, `x = c*(1 - |(h/60) % 2 - 1|)`, `m = v - c`, with the sector given by `(h/60.0) as u32`.
  - Each channel is `((ch + m) * 255.0).round() as u8`.
  - `hue::fallback_hue` (`ui/src/hue.rs:24-31`) is the same hash, and the test at `ui/src/hue.rs:175-187` checks
    that the two agree.

### 2.6 Generated label (`ui/src/cart.rs:651-678`) and text (`ui/src/text.rs`)

```rust
// fill lw*lh with [bg, 255]
let (max_px, max_h) = match s.mould {
    Mould::Gba => (lh as f32 / (MAX_LINES as f32 * 1.36), f32::INFINITY),     // 136/4.08 = 33.333332
    Mould::Notched | Mould::Rounded => { let room = (lh - 2 * PAD) as f32; (room / MAX_LINES as f32, room) } // 59.666668, 179
};
let layout = text::fit_box(font, title, (lw - 2 * PAD) as f32, max_h, MAX_LINES, max_px, MIN_PX);
text::draw_centred(&mut rgba, lw, lh, &layout, ink(bg));
```

**`ink`** (`:680-687`):

- If `0.2126*r + 0.7152*g + 0.0722*b > 140.0` (f32), the ink is `[0x1a,0x18,0x16]`.
- Otherwise it is `[0xf4,0xf1,0xea]`.

**Font** (`ui/src/text.rs:10, 18-22`):

- The font is `include_bytes!("../assets/label.ttf")` (Open Sans Bold).
- It is loaded with `fontdue::Font::from_bytes(..., FontSettings::default())` into a `OnceLock<Option<Font>>`.
- If the font is `None`, the label is a flat colour with no text (`ui/src/cart.rs:658`).

**`fit_box`** (`ui/src/text.rs:36-73`):

- The text is upper-cased with `str::to_uppercase`, which is Unicode-aware, so `ß` becomes `SS`.
- Starting at `px = max_px`, while `px > min_px`:
  - `tracking = (px*0.10).round()` (`:159-161`).
  - `lines = wrap(..., break_words=false)`.
  - The size is accepted if `lines.len() <= max_lines`, every `line_width <= max_w`, and
    `new_line_size * n <= max_h`.
  - Otherwise `px -= 1.0`.
- Because the steps keep the fractional part, the sizes tried are 33.333332, 32.333332, ... 10.333332 (or 59.666668
  and down).
- **Fallback:** `px = min_px` (exactly 10.0), with `wrap(..., break_words=true)` truncated to `max_lines`.
- Text can therefore overflow horizontally or be cut. My example "SUPERCALIFRAGILISTICEXPIALIDOCIOUS" lands at
  10.333332 on GBA as one line, and at 10.0 on GB, split by `break_word` (§8).

**`line_width`** (`:149-157`):

- The sum of `font.metrics(ch, px).advance_width`, plus `tracking * (n-1)`.
- There is **no kerning**.

**`wrap`** (`:163-197`) is greedy on `split_whitespace`. **`break_word`** (`:199-217`) splits a word character by
character once it is too wide.

**`coverage_from`** (`:109-140`):

```rust
let line_h = vm.new_line_size;
let mut baseline = (dst_h as f32 - line_h * n as f32) / 2.0 + vm.ascent;
for line in lines {
    let mut pen = (dst_w as f32 - line_width(font, line, px, tracking)) / 2.0;
    for ch in line.chars() {
        let (m, cov) = font.rasterize(ch, px);
        stamp(&mut out, dst_w, dst_h,
              (pen + m.xmin as f32).round() as i32,
              (baseline - (m.height as f32 + m.ymin as f32)).round() as i32, &cov, m.width, m.height);  // max-combine
        pen += m.advance_width + tracking;
    }
    baseline += line_h;
}
```

- Glyphs are rasterised at the origin, so there is no sub-pixel offset. Only their integer placement is rounded.
- `stamp` (`:220-235`) keeps the per-pixel maximum of the coverage and clips to the label box.

**`blend`** (`:237-244`), used by `draw_centred` (`:75-81`) wherever `a > 0`:

```rust
let under = px[3] as u32 * (255 - a) / 255;
let out = a + under;
px[c] = ((colour[c] as u32 * a + px[c] as u32 * under + out / 2) / out) as u8;
px[3] = out as u8;
```

### 2.7 Imported label art (`ui/src/art.rs`)

- `cart_face_with` expects `art` to be **exactly `lw*lh*4` bytes**. `paste_label` indexes without checking and
  panics on a short buffer.
- slot-mini makes those bytes with `cover` or `cover_bytes` (`:8-16`): `decode_png_bytes` followed by `cover_rgba`.

**`decode_png_bytes`** (`:70-104`):

- It uses png 0.17 with `Transformations::normalize_to_color8()` and `Limits { bytes: 64 << 20 }`.
- Rgb, Grayscale and GrayscaleAlpha are widened to RGBA with alpha 255 where the source has none.
- `Indexed => return None` is effectively dead code, because the EXPAND transform turns palettes into Rgb or Rgba.
- The EXIF orientation from an `eXIf` chunk is applied by `orient` (`:106-172`).
- `unpremultiply` (`:174`) is unused.

**`cover_rgba`** (`:18-39`), a centre-crop "cover" fit with a box filter, in f32:

```rust
let scale = (w as f32 / sw as f32).max(h as f32 / sh as f32);
let ox = (sw as f32 - w as f32 / scale) / 2.0;   let oy = (sh as f32 - h as f32 / scale) / 2.0;
x0 = ox + x as f32 / scale; x1 = ox + (x + 1) as f32 / scale;   (y likewise)
```

**`box_average`** (`:41-63`):

- `xa = floor(x0).max(0) as u32 .min(sw-1)` and `xb = (ceil(x1) as u32).max(xa+1).min(sw)`; y works the same way.
- Every source pixel in the box counts in full. There are no fractional edge weights.
- Each of the four channels is averaged as `(acc + n/2)/n`, **on straight alpha**, with no premultiplying.

**`paste_label`** (`ui/src/cart.rs:689-706`):

- Pixels with source alpha 0 are skipped.
- Otherwise `rgb = (src*a + dst*(255-a) + 127)/255`.
- **The face's alpha is not changed**; it is still 255 on the label box from §2.3.

### 2.8 Silhouette clip (`ui/src/cart.rs:319-323`)

```rust
px[3] = ((px[3] as u32 * *cover as u32 + 127) / 255) as u8;   // cover = mask alpha
```

This is the last step. RGB is not changed, and fully clipped pixels keep their RGB.

### 2.9 Clear and glitter carts: the layer stack (not part of `cart_face_with`)

The face of a clear or glitter cart is only partly opaque: 204/255 off the label. On the device it is drawn over two
more layers.

**`cart_interior`** (`ui/src/cart.rs:233-260`):

- GBA uses `gba_interior.png` with no mask. GB/GBC uses `gb_interior.png` or `gbc_interior.png`, with
  `alpha = (a*mask+127)/255` first.
- Pixels with alpha 0 are skipped. For the rest, every channel becomes `overlay(px, shell.colour)` and then
  `alpha = (a*204+127)/255`.

**`cart_backing`** (`:264-286`):

- GBA uses `board.png` as it is.
- GB/GBC uses `gb_board.png` with `alpha = (a*mask+127)/255`. Notched and Rounded both use the same `gb_board.png`.

**Order: interior, then board, then face.**

- The shelf draws them in that order: `ui/src/shelf.rs:453` `layers`, with the comment "Back plastic, then the board,
  then the front shell" at `:474`.
- The one place that flattens them into a single image is the studio's `tilted` (`app/src/studio_ui.rs:1136-1158`):

```rust
let mut flat = Sprite::new(face.w, face.h);
if shows_interior(cart) {
    for layer in [cart_interior(cart), cart_backing(shell)] {
        let s = Sprite::from_rgba(layer.w, layer.h, &layer.rgba).resized(r.w.round() as u32, r.h.round() as u32); // same size -> no-op
        flat.draw_over(&s, r.x.round() as i32, r.y.round() as i32);
    }
}
flat.draw_over(&Sprite::from_rgba(face.w, face.h, &face.rgba), 0, 0);
```

- `board_in` is the identity (`ui/src/board.rs:432-434`). `resized` to the same size is a clone
  (`gfx/src/canvas.rs:98-106`).
- The flattened result is therefore exact premultiplied integer maths:
  - `premultiply` (`gfx/src/canvas.rs:45-52`).
  - `scale_px` with its rounding (`:11-18`).
  - `draw_over`, which gives `s + scale_px(d, 255-a)` (`:147-170`).
  - `to_rgba`, which unpremultiplies as `(c*255 + a/2)/a` (`:82-93`).
- This is the recipe to port for a single flat clear cart. Gate it against `slot_mini_gfx::canvas::Sprite`, used
  natively.

### 2.10 What `cart_shadow` really is

- `shadow()` (`ui/src/cart.rs:207-213`) makes black RGB with alpha equal to the mask.
- The shelf draws it only behind carts that are fading (alpha < 1), as an opaque backing (`ui/src/shelf.rs:629-645`).
- It is **not** a drop shadow. BRIEF §4.4 asks for a "soft drop shadow", which is new work and has no slot-mini
  source to match.

### 2.11 Code that is not used at runtime

- `neutral_shell`, `dress`, `stamp_console`, `relief`, `shade_of` and `luma` are in `ui/src/cart.rs:396-548`.
- So are `CLEAR_RIM = 5` (`:550`) and `LABEL_WELL` (`:34`).
- slot-mini never calls or exports any of these. `neutral_shell` is missing from the `pub use cart::{...}` list at
  `ui/src/lib.rs:57-63`.
- They are the **generator** of the `*_neutral.png` templates in slot's `crates/slot-ui/examples/raster_templates.rs:3,118`.
  That is for the vector-masters report, not the face port.

---

## 3. Default shell selection

### 3.1 Colour and finish: `shell_for` (`ui/src/shell.rs:84-92`)

1. `chosen_shell(cart)` (`:117-125`): if `cart.shell` is `Some`, use its colour. Solid becomes Solid, **Clear becomes
   Translucent**, and Glitter stays Glitter. **The outline does not affect the colour.**
2. GBA or GBAV: `gba_shell_for(&gba_code(cart))`.
   - `gba_code` (`:110-115`) takes `cart.code` when it is not empty.
   - Otherwise it uses `header_index::gba_code(rom)`, which reads the 4 bytes at `0xac` (`store/src/gba.rs:13-22`).
   - Those bytes go through `text_from_bytes`: cut at the first NUL, require UTF-8, trim, and treat an empty result
     as `None` (`store/src/gba.rs:57-61`), which becomes `""`.
3. GB or GBC: `gb_shell_for(rom)` (`:131-133`) = `gb_shell_from(gb::cached_header(rom), rom)` (`:135-148`).
   - With no header (file missing, or shorter than 0x150), the result is `flag_shell(gb::class(rom))`. That re-reads
     the single byte at 0x143.
   - Otherwise it is `by_code(h.code, GB_CODES)`, then the `GB_OVERSEAS_TITLES` match (only when `!h.japan`), then
     `flag_shell(h.class())`.

**`lookup(code, EXACT, FAMILY)`** (`:211-221`):

1. Try `by_code`.
2. Then try the family, keyed by the **first byte** of the code.
3. Then `DEFAULT_SHELL`.

**`by_code`** (`:223-229`) tries the first 4 characters, then the first 3.

GBA tables (`:24-52`):

| Key | Colour | Finish |
|---|---|---|
| default (`DEFAULT_SHELL`) | `35353a` | Solid |
| AXV | `c2332e` | Translucent |
| AXP | `2f5cc0` | Translucent |
| BPE | `399c3c` | Translucent |
| BPR | `d85224` | Solid |
| BPG | `63b044` | Solid |
| U3I, U32, U33 (`CLEAR`) | `d9dbd8` | Translucent |
| V49 | `a9513b` | Solid |
| KYGE, KYGP (`YOSHI`) | `2f8f4e` | Solid |
| RZW | `5f6264` | Translucent |
| RZWJ | `eceee8` | Solid |
| family `M` | `c6c6c9` | Solid |

GB/GBC tables (`:54-82`):

| Key | Colour | Finish |
|---|---|---|
| `DMG_SHELL` (class Original) | `9a978f` | Solid |
| `DUAL_MODE_SHELL` (class DualMode; also AAUJ, AAXJ, BMG) | `333031` | Solid |
| `GB_CLEAR_SHELL` (class ColourOnly) | `7c7a8a` | Translucent |
| AAU | `b38b3a` | Solid |
| AAX | `a9aaa7` | Solid |
| BYT, BXT (`CRYSTAL`) | `86b9bf` | **Glitter** |
| KTN, KKK (`KIRBY`) | `ec94b4` | Translucent |
| KCE | `1f9fb6` | Translucent |
| VCA | `f0a95e` | Translucent |
| VPHJ | `e2b413` | Solid |
| title `POKEMON RED` (not Japan) | `c0282c` | Solid |
| title `POKEMON BLU` (not Japan) | `2b3a88` | Solid |
| title `POKEMON YEL` (not Japan) | `e9a826` | Solid |

### 3.2 GB header parsing (`store/src/gb.rs`)

- Offsets (`:10-17`): `TITLE_OFF = 0x134`, `TITLE_LEN = 11`, `CGB_OFF = 0x143`, `CODE_OFF = 0x13f`,
  `DEST_OFF = 0x14a`, `HEADER_LEN = 0x150`.
- `Header::parse` (`:28-46`):
  - It needs at least 0x150 bytes.
  - The title is cut at the first NUL, decoded with `from_utf8_lossy`, then trimmed.
  - `code` is the 4 bytes at 0x13f, but only if **every** byte is an ASCII capital or a digit; otherwise it is `""`.
  - `cgb` is byte 0x143.
  - `japan = bytes[0x14a] == 0`.
- `class_of` (`:95-101`): `0xc0` means ColourOnly, `0x80` means DualMode, and anything else (or a failed read) means
  Original.

### 3.3 Outline: `gb_shell_of` (`ui/src/cart.rs:115-127`)

1. GBA or GBAV gives `None` (the GBA shape).
2. `cart.shell.outline` set to Notched or Rounded wins.
3. Otherwise (no choice, or `Auto`) it uses `gb::cached_class(rom)`: ColourOnly gives **Rounded**; Original and
   DualMode give **Notched**.

**The platform folder (Gb or Gbc) is not consulted.** A GBC-folder cart whose ROM cannot be read is drawn Notched
with the DMG colour; my harness confirmed this (§8, `gb_norom_gbcfolder`). `folder_gb_shell` (`:78-88`), which does
use the folder, is used only by the shelf before headers are indexed (`shelf_shape`, `:95-113`), and never by the
face.

### 3.4 What this means for the port

- The port's API should take **header bytes** instead of a path: the first 0x150 bytes for GB, and bytes 0xa0..0xb0
  for GBA. Then the same tables and parsers can run with no `std::fs`.
- The GBA family lookup keys on `code.as_bytes().first()`. An empty code gives `DEFAULT_SHELL`.
- On the device, Onion ROMs can be `.zip` or `.7z` (`store/src/platform.rs:48-49`). The header readers read raw file
  offsets, so for an archive the "header" is archive bytes (§S9).

---

## 4. Dependencies and wasm32 compatibility

| Item | Pure? | wasm32 | Notes |
|---|---|---|---|
| `slot-mini-ui` as a whole | no | **fails** | It depends on `slot-mini-store`. `cargo build -p slot-mini-ui --target wasm32-unknown-unknown` fails at `store/src/saves.rs:30-31` (`libc::time`, `libc::tm`); see §8. This confirms `docs/DECISIONS.md` D3. |
| `slot-mini-store` | no | fails | `libc` (`store/Cargo.toml:11`, `saves.rs:30-35`, `atomic.rs:33`). The header readers use `std::fs::File` (`gb.rs:103-107`, `gba.rs:24-55`). `header_index` is a global `Mutex<HashMap<PathBuf,_>>` plus `std::fs::metadata` and `UNIX_EPOCH` (`header_index.rs:10, 34-72, 187-193`). Port `Header::parse`, `class_of` and `text_from_bytes` as byte functions. |
| `slot-mini-gfx` | mostly | **builds** | Checked (§8). `evdev` and `fbdev` are gated by `cfg(target_os="linux")` (`gfx/src/lib.rs:8-11`). `libc` is still a dependency (`gfx/Cargo.toml:18`), but nothing that is compiled uses it on wasm. You could depend on it for `Sprite`, but porting `premultiply`, `scale_px`, `draw_over`, `to_rgba` and `resized` (about 120 lines) is simpler and keeps `cart-render` free of the submodule. |
| `fontdue` 0.9.5 | yes | builds | Workspace `"0.9"` (`reference/slot-mini/Cargo.toml:12`), locked at 0.9.5. Default features are `simd` and `hashbrown`. **Glyph output differs between x86 and wasm**: see §5.4 and §S1. |
| `png` 0.17.16 | yes | builds | Checked (§8). |
| `tiny-skia` 0.11.4 | yes | — | Used only by `house_label` (`ui/Cargo.toml:16`). It is **not needed** for the face. |
| `unicode-normalization` | yes | — | Used only by `cart_shell::key` (`store/Cargo.toml:10`). It is not needed for the face. |
| `std::sync::OnceLock` caches | — | fine | std on `wasm32-unknown-unknown` supports `OnceLock`. |
| `std::fs` uses in the face path | — | must go | `art::cover` and `art::decode` (`ui/src/art.rs:8-11, 65-68`), and the header reads above. |

Toolchains:

- slot-mini pins Rust 1.96 (`reference/slot-mini/rust-toolchain.toml`). cart-art uses 1.97.
- The code needs `u32::is_multiple_of` (`ui/src/cart.rs:640`), which exists in both.
- I ran everything here with `stable` (1.97).

---

## 5. Scale analysis

### 5.1 Which steps are scale-free

These are integer or f32 maths on one pixel at a time, and port unchanged:

- `overlay`, the clear alpha (×204), `lerp`, `paste_label`, `clip_to_silhouette`
- the interior and backing alpha maths
- `label_colour` and `hsv_to_rgb`, `ink`
- the alpha rule in `shell_face_of`

### 5.2 Which steps depend on resolution

Columns: the constant or step, where it is, and what to do at scale `k` (device is `k = 1`).

- **Template sizes** 360×212 and 312×337 (`ui/src/cart.rs:16-21`, `bitmaps.rs:19-22`).
  - Take them from the rasterised template at `k`.
  - Keep the device constants for `k = 1`.
- **GBA label box** `label_panel(w,h)`, in thousandths with rounding (`ui/src/cart.rs:25-39`).
  - It is already proportional, so apply the same formula to the scaled `w×h`.
  - At `k = 1` it reproduces (48, 50, 264, 136).
- **GB/GBC label boxes**, literal pixels: (44,95,223,199) and (45,110,223,199) (`ui/src/cart.rs:41-52`).
  - These need a rule such as `round(v*k)`.
  - Assert that `k = 1` gives exactly the constants.
  - Check the scaled box against the scaled template's label well. The vector-masters report should confirm where
    the well sits in the SVG.
- **`PAD = 10`**, **`MIN_PX = 10.0`** (`:54-56`).
  - Scale both by `k`.
- **The `px -= 1.0` step** in `fit_box` (`ui/src/text.rs:62`).
  - Use `px -= k`, so the candidate sizes are exactly `k×` the device's, and line breaks match the device. fontdue
    does no hinting, so advances scale linearly.
- **`tracking = (px*0.10).round()`** (`ui/src/text.rs:159-161`).
  - It rounds to whole pixels, so at `k` it is `round(k*px_dev*0.1)`, which is not `k*round(px_dev*0.1)`.
  - The difference is under 1 device pixel and is fine for gate 2.
  - Line breaks are chosen with this tracking, so a borderline title can wrap differently at `k`. Option: compute
    the layout at device scale and render it at `k` (§S2).
- **Glyph placement** `.round()` (`ui/src/text.rs:129-130`).
  - Inherent; the error is under 1 px at any scale.
- **Glitter `fleck(x,y)`**, a 1-pixel hash on absolute coordinates (`ui/src/cart.rs:635-641`).
  - At 1000 px the fleck pattern would be a different random set, and each fleck 1/k the size. After downscaling,
    every fleck is diluted by `1/k²`.
  - Recommendation: evaluate `fleck(x / k, y / k)` (integer divide) so each fleck becomes a `k×k` block. This is
    exact at `k = 1`, and box-downscales back to the device pattern for integer `k`.
- **`bleed`**, a 1-pixel ring (`ui/src/bitmaps.rs:74-97`).
  - It is only visible in the RGB of pixels with alpha 0.
  - Port it as-is and run it on the high-resolution templates too.
- **Mask edges**: the alpha of `*_cart.png`.
  - Come from the high-resolution rasterisation.
- **`cover_rgba`** (`ui/src/art.rs:18-63`).
  - It works for any `lw×lh`. Feed it the scaled label size.
  - Imported art should be decoded at full resolution and covered straight to the scaled box. Do not upscale the
    device-size label.
- **The final fit to 1000 px** (BRIEF §4.4: longest side at 90% by default, centred, plus a drop shadow).
  - This is new code with no slot-mini equivalent.

### 5.3 Recommended approach

- **Use an integer `k` for templates.** Rasterise at an integer `k` (for example `k = 3`, giving 1080×636 and
  936×1011), compose the face at `k`, then make one box-filter downscale to the fit box (900 px on the longer side).
  - The fit box is `900/360 = 2.5×` for GBA and `900/337 = 2.67×` for GB, so a direct `k` would not be an integer.
  - This keeps every per-pixel step integral and exact, makes the glitter blocks exact, and avoids upscaling (BRIEF
    §5.6).
  - The downscale can reuse `Sprite::resized`, a separable fixed-point box filter (`gfx/src/canvas.rs:98-143`).
- **Byte-exact means RGB under alpha 0 as well.**
  - `CartFace.rgba` keeps the RGB from `bleed`, then the overlay, under alpha 0.
  - Gate 1 should compare all bytes, which is cheap if `bleed` is ported. Comparing only premultiplied values would
    hide `bleed` bugs.
- **Composition order is fixed:**
  1. shell face (recolour + alpha + glitter)
  2. label paste
  3. clip
  4. (clear only) flatten over interior + board using premultiplied `draw_over`
  5. downscale
  6. place on the 1000×1000 canvas
  7. drop shadow under the cart

### 5.4 Determinism across targets

- All slot-mini face maths is integer, or IEEE f32 with no FMA contraction. Rust does not fuse operations, so it is
  deterministic across targets, **except fontdue**.
- fontdue 0.9.5 chooses SSE code on `x86/x86_64` with the `simd` feature, and scalar code on every other target.
  - The selection is in `fontdue-0.9.5/src/platform/mod.rs:1-9`.
  - The scalar targets include **wasm32** and the device's **armv7** (`reference/slot-mini/.cargo/config.toml:3-8`).
- The SSE `get_bitmap` computes the coverage prefix sum in a different addition order
  (`fontdue-0.9.5/src/platform/float/get_bitmap.rs:3-17` vs `:21-67`).
- Measured (§8):

| Comparison | Result |
|---|---|
| wasm32 vs native scalar | byte-identical |
| x86 SIMD vs scalar | 2 bytes differ out of 1,852,348, by 1 |

- The two differing bytes are glyph `P` at 52.666668 px and `Q` at 25.666668 px.
- slot-mini's own golden tests allow for this. They permit small differences "so that the same test passes on x86
  and on armv7 under qemu, whose float rounding can move an anti-aliased edge by a step"
  (`app/tests/common/mod.rs:176-179`, threshold `:209-214`).
- Consequences:
  1. Gate 1 run natively on x86 passes: both sides link the same fontdue, with SIMD, because features unify across
     dev-dependencies.
  2. The wasm build is **not** byte-identical to the native x86 reference. It *is* identical to the device's armv7
     scalar path.
  3. If CI compares wasm output with goldens made natively on x86, use a tolerance, or make the goldens with fontdue
     `default-features = false`. That only works if slot-mini-ui is not in the same build, since features unify.
- Pin `fontdue = "=0.9.5"` and `png = "=0.17.16"` in the cart-art workspace. If the port and the dev-dependency
  resolve to different fontdue versions, gate 1 could break without warning.

---

## 6. Assets and licences

### 6.1 Templates

Templates live in `reference/slot-mini/assets/` (the `include_bytes!("../../../assets/…")` paths in
`ui/src/bitmaps.rs:36-56, 235-240`). All are RGBA, sizes checked with PIL. All 13 files in this table are
byte-identical to slot `07c4a33` `assets/` (md5, §8).

| File | Size | Used for |
|---|---|---|
| `gba_neutral.png` | 360×212 | GBA shell, solid. Has "GAME BOY ADVANCE" lettering baked in. |
| `gba_clear.png` | 360×212 | GBA shell, clear or glitter. **Byte-identical to `gba_neutral.png`** (md5 `f4b689a3…`). |
| `gb_neutral.png` | 312×337 | GB shell, solid **and** clear or glitter. Has "Nintendo GAME BOY™" baked in. |
| `gbc_neutral.png` | 312×337 | GBC shell, solid. Has "GAME BOY COLOR" baked in. |
| `gbc_clear.png` | 312×337 | GBC clear or glitter. **Byte-identical to `gbc_neutral.png`** (md5 `32ee2878…`). |
| `gba_cart.png`, `gb_cart.png`, `gbc_cart.png` | 360×212 / 312×337 | Silhouette masks (alpha only). |
| `gba_interior.png`, `gb_interior.png`, `gbc_interior.png` | 360×212 / 312×337 | Clear back plastic. |
| `board.png` | 360×212 | GBA backing. |
| `gb_board.png` | 312×337 | GB and GBC backing. |
| `gb_board_empty.png`, `chip.png` (59×41), `gb_chip.png` (59×92), `socket.png` (64×46) | — | Board and chip scenes. Not in the face path. |

`ui/assets/lettering_{gb,gba,gbc}.png` are not referenced by any slot-mini `.rs`, `.toml`, `.sh` or `.py` file. slot
produces them in `crates/slot-ui/examples/lettering.rs:199-247` (for the vector-masters report).

### 6.2 Font

- `ui/assets/label.ttf` is **Open Sans Bold**, version 3.003 (`fc-query` fontversion 196805).
- "Copyright 2020 The Open Sans Project Authors", under the SIL OFL 1.1 (`ui/assets/label.ttf.OFL.txt:1`).
- sha256 `27da758f4dcac9a65abe914c13b463b42982b9909bc65713424099f4810bd1e6`.
- It is identical to slot's `crates/slot-ui/assets/label.ttf`.
- The OFL allows bundling. Ship `label.ttf.OFL.txt` alongside it.

### 6.3 Code and art licence

- Code is GPL-3.0-or-later. Sources:
  - `reference/slot-mini/Cargo.toml:8`
  - `reference/slot-mini/LICENSE`
  - every file header, for example `ui/src/cart.rs:4`
  - `reference/slot-mini/README.md:506-511`, which also notes "slot's README badge says MIT, but its workspace is
    GPL-3.0-or-later"
- Art: "slot's skeuomorphic artwork is by **Markus** (MarkusMaribu)" (`reference/slot-mini/README.md:492`,
  `reference/slot/README.md:90-91`).
- **Neither repo has a separate licence statement for the art.** The art ships inside GPL repos, and slot-mini
  `licenses/` has only `slot-GPL-3.0.txt`.
- BRIEF §3 says "All of the reused code and art is GPL-3.0-or-later". The lead should record that assumption in
  `docs/THIRD-PARTY.md` and, if possible, confirm it (§S8).
- **Trademarks:** the shell PNGs have Nintendo console names and "Nintendo … ™" baked into the pixels. The licence
  covers copyright, not trademark (§S8).

---

## 7. Recommended module layout and parity fixtures

### 7.1 `crates/cart-render` (pure: no `std::fs`, no globals)

```
src/lib.rs        public API + attribution summary
src/geom.rs       Shape/Mould, Spec at scale k: template w×h, label boxes (label_panel; GB/GBC boxes ×k),
                  PAD/MIN_PX/px-step ×k                       <- ui/src/cart.rs:16-56, 64-76, 129-197
src/templates.rs  Templates { k, shells[mould][clear], masks, interiors, boards } from RGBA buffers;
                  load(): crop_centre / nearest scale / bleed   <- ui/src/bitmaps.rs:58-120, 233-260, silhouette.rs
                  (device templates: copy the 13 PNGs into crates/cart-render/assets/device/ with licence notes,
                  or include_bytes! them from the submodule in tests only)
src/header.rs     GbHeader::parse(&[u8]), class_of, gba_code(&[u8]) with text_from_bytes semantics
                                                              <- store/src/gb.rs:10-51, 95-101; store/src/gba.rs:10-22, 57-61
src/shell.rs      Finish, Shell, EXACT/FAMILY/GB_CODES/GB_OVERSEAS_TITLES, lookup, by_code, flag_shell,
                  chosen_shell, shell_for(input), gb_shell_of(input)   <- ui/src/shell.rs:11-229, ui/src/cart.rs:115-127
src/recolour.rs   overlay, CLEAR_ALPHA, shell_face_of (on_label rule), fleck (with k-blocking), lerp
                                                              <- ui/src/cart.rs:550-649
src/label.rs      clean_label, label_text, label_colour, hsv_to_rgb, ink, generated_label,
                  cover_rgba + box_average, decode_png_bytes + EXIF orient   <- ui/src/cart.rs:325-362, 651-725; ui/src/art.rs
src/text.rs       label font (include_bytes), fit_box, wrap, break_word, line_width, tracking_for,
                  coverage_from, stamp, blend                 <- ui/src/text.rs (whole file, minus draw_left/fit if unused)
src/face.rs       cart_face_with(input, label) = shell_face -> paste_label -> clip_to_silhouette; bare_face
                                                              <- ui/src/cart.rs:293-323, 689-706
src/layers.rs     cart_interior, cart_backing/gb_backing, flatten(face) = interior ▸ board ▸ face via
                  premultiply/scale_px/draw_over/to_rgba      <- ui/src/cart.rs:233-286; gfx/src/canvas.rs:11-18, 45-93, 147-170
src/compose.rs    NEW: downscale to fit box (box filter, port of Sprite::resized gfx/src/canvas.rs:98-143 + weights),
                  centre on 1000×1000, soft drop shadow (no slot-mini source), PNG encode (deterministic settings)
```

Input type, replacing `Cart` and path reads:

```rust
pub struct FaceInput<'a> {
    pub system: System,              // Gba | Gb | Gbc  (Gbav ≡ Gba)
    pub stem: &'a str,               // for the text label
    pub header: &'a [u8],            // GB: first 0x150 bytes; GBA: at least 0xb0 bytes (or pass `code`)
    pub code: Option<&'a str>,       // GBA code if already known (mirrors Cart.code)
    pub choice: Option<ShellChoice>, // outline/colour/finish (Outline::Auto ⇒ header class)
}
```

Keep `System` in the input, even though `gb_shell_of` ignores it for GB and GBC, so the API can choose the GBA path.
The GB/GBC header-less fallback must stay **Notched + DMG** to match the device (§3.3).

### 7.2 Gate 1 mechanics (native)

- **Dev-dependencies:**
  - `slot-mini-ui`, `slot-mini-store` and `slot-mini-gfx`, by path under `../../reference/slot-mini/crates/`.
  - `tempfile`.
  - My scratch harness proves path dependencies on slot-mini crates build from outside their workspace (§8).
- **ROM files for the slot-mini side:**
  - Write ROM header bytes to a temp file, using **one unique path per fixture**. `header_index` caches by path for
    the whole process (`store/src/header_index.rs:34-72`).
  - Set `Cart { label: None, title: "", .. }`.
  - Feed the same header bytes to the port.
- **The art argument:**
  - Imported-label fixtures: call `slot_mini_ui::cover_bytes(png, lw, lh)` (`ui/src/art.rs:13-16`) and pass the
    result to **both** sides. Gate the port's `cover_rgba` and `decode_png_bytes` separately against `cover_bytes`.
- **Compare:** `(w, h)` and all of `rgba`, byte for byte.
- **Clear and glitter carts:** also gate `cart_interior`, `cart_backing` and the flattened stack against the
  `tilted` recipe built from `slot_mini_gfx::canvas::Sprite`.

### 7.3 Parity fixture list (device scale, `k = 1`)

Names match the scratch harness (§8) where they overlap.

**Systems × shapes × finishes (via `ShellChoice`):**

1. `gba_solid_choice`: GBA, Auto, `2060c0`, Solid.
2. `gba_clear_choice`: GBA, Clear. Include the flattened variant.
3. `gba_glitter_choice`: GBA, Glitter. Include the flattened variant.
4. GB Notched solid, clear and glitter. Choice outline Notched, on a DMG ROM.
5. GBC Rounded solid, clear and glitter. Choice outline Rounded, on a colour-only ROM.
6. `gb_rounded_override`: GB folder, DMG ROM, outline Rounded.
7. `gbc_notched_override_clear`: GBC folder, colour-only ROM, outline Notched, Clear.
8. `Outline::Auto` with a colour on GB and on GBC. The outline comes from the header.

**Header defaults (no choice):**

9. `gba_default`: code `ZZZZ`. Expect `35353a` Solid.
10. `gba_axv_code`: `cart.code = "AXVE"`. Expect Translucent `c2332e`.
11. `gba_axv_rom`: `code = ""`, read from the ROM at 0xac.
12. `gba_bpr`: BPR, Solid.
13. `gba_family_m`: family `M`.
14. U3I `CLEAR`, KYGE `YOSHI`, and RZW vs RZWJ. RZWJ tests that the 4-character key wins over the 3-character one.
15. GBA with an empty or unreadable code. Expect `DEFAULT_SHELL`.
16. `gb_dmg`: cgb 0x00. Expect Notched, `9a978f`.
17. `gb_dual`: cgb 0x80. Expect Notched, `333031`.
18. `gbc_colour_only`: cgb 0xc0. Expect Rounded, Translucent `7c7a8a`.
19. `gbc_crystal_glitter`: code BYTE. Expect Rounded, Glitter.
20. `gbc_kirby_clear`: KTNE.
21. AAUJ: tests the 4-character dual-mode key.
22. `gb_red_overseas`: title `POKEMON RED`, dest 1.
23. `gb_red_japan`: the same title with dest 0. Expect DMG.
24. A header code with a lower-case or non-ASCII byte. Expect `code = ""`.
25. `gb_norom_gbcfolder`: GBC folder, unreadable ROM. Expect Notched and DMG.

**Labels:**

26. `label_exact_opaque`: 264×136 opaque.
27. `label_wide_opaque`: 800×300. Tests the cover crop on x.
28. `label_tall_alpha`: 300×700 with alpha. Tests the paste blend over the grey well, and glitter flecks showing
    through.
29. A grey-alpha PNG.
30. An indexed and tRNS PNG.
31. A PNG with EXIF orientation 6.
32. A GB/GBC label (223×199).

**Text labels:**

33. A single short word, which reaches `max_px`: `"A"` gives 33.333332 on GBA and 59.666668 on GB.
34. `"Tetris (World)"`: brackets stripped.
35. `"Pokemon - Ruby Version (USA)"`: the `-` is dropped and the text wraps to 3 lines.
36. `gba_long_title`: shrinks to 18.333332 px on 3 lines.
37. `gba_one_long_word`: reaches the `min_px` fallback with `break_word` on GB.
38. `gba_unicode`: `ß` becomes `SS`, plus accented capitals. Glyphs missing from the font fall back to `.notdef`.
39. A stem that is all brackets, `"(Proto)"`. `clean_label` returns the raw stem.
40. Light and dark ink: pick titles whose `label_colour` lies on each side of luma 140, or call `text_label` with
    explicit colours `[0xff,0xff,0xff]` and `[0,0,0]`.

**Other entry points:**

41. `text_label(cart, colour)` with a custom colour.
42. `bare_face`.
43. `cart_interior` for GBA, Notched and Rounded.
44. `cart_backing` for GBA, Notched and Rounded.
45. The flattened clear stack for 3 shapes.

---

## 8. Commands run and results

Nothing was written inside `reference/`. `git -C reference/slot-mini status --short` was empty after every step.
Scratch files are in `/tmp/claude-0/-home-user-cart-art/f7ae98fb-7109-5287-9187-57f095fb2fc5/scratchpad`.

**1. slot-mini-ui unit tests (native).**

```
cd reference/slot-mini && RUSTUP_TOOLCHAIN=stable CARGO_TARGET_DIR=/tmp/research-target cargo test --locked -p slot-mini-ui hue
```

- Result: 10 passed.
- Without the filter: **33 passed, 1 ignored**. The ignored test is `house_label::tests::a_game_boy_label_is_the_shape_of_its_own_well`:
  "fails in slot itself at e66715d".
- There are no unit tests for `cart_face_with` in slot-mini-ui. The only face coverage is the app's shelf goldens
  (`app/tests/shelf.rs`), which run with a tolerance.

**2. wasm32 build of slot-mini-ui.**

```
cd reference/slot-mini && RUSTUP_TOOLCHAIN=stable CARGO_TARGET_DIR=/tmp/research-target cargo build --locked -p slot-mini-ui --target wasm32-unknown-unknown
```

- Result: **fails** with `E0425 cannot find function time in crate libc` at `store/src/saves.rs:30`, `tm` at
  `:31`, and `ok` at `:36`.
- `-p slot-mini-gfx --target wasm32-unknown-unknown` **builds**.

**3. Native face harness** (scratch crate `faces/`).

- It depends on slot-mini-ui, slot-mini-store and slot-mini-gfx by path and renders the fixtures named in §7.3.
- It wrote PNGs and a summary to `scratchpad/out/`, and made a flattened image for each clear cart following the
  `tilted` recipe.
- **Every face was identical when rendered twice in one process and across two processes** (`diff out/summary.txt
  out2/summary.txt`).
- Observed values:

| Fixture | Observed |
|---|---|
| `gba_default` | `35353a` Solid; title "Unknown Game"; label colour `835bbd`; 411 partly transparent pixels (anti-aliased mask edge) |
| `gba_axv_code`, `gba_axv_rom` | `c2332e` Translucent; 37,208 partly transparent pixels (×204 clear alpha) |
| `gb_norom_gbcfolder` | Notched, `9a978f`; confirms that the folder is ignored |
| `gb_red_overseas` | `c0282c` |
| `gb_red_japan` | `9a978f` |
| `gbc_crystal_glitter` | Rounded, `86b9bf` Glitter |
| `fit("Pokemon Ruby Version")` | GBA 33.333332 px, 3 lines, tracking 3; GB 34.666668 px |
| `fit("The Legend of Zelda A Link to the Past & Four Swords")` | GBA 18.333332 px, 3 lines; GB 14.666668 px |
| Fleck hits on 360×212 | 803 |

- I viewed a contact sheet (`scratchpad/out/sheet.png`); the faces look right.

**4. fontdue determinism** (scratch crate `glyphs/`).

- It rasterises 54 characters at all 75 candidate sizes `fit_box` can try (GBA 33.33→10.33, GB 59.67→10.67, and
  10.0), and dumps the metrics and coverage.
- Native x86, `default-features = false` (scalar): fnv `9577ec322d5f6974`.
- Native x86 with `simd`: fnv `ff8fe9315479e0b2`. **2 of 1,852,348 bytes differ, each by 1** (`P` at 52.67 px, `Q`
  at 25.67 px).
- wasm32-unknown-unknown (the same scalar code, run in Node 22): **byte-identical to native scalar**.

**5. wasm32 build of the port's dependencies** (scratch crate `wasmdeps/`).

- `png =0.17.16` + `fontdue =0.9.5` build for `wasm32-unknown-unknown` (release).

**6. Asset checks.**

- md5 shows `gba_clear == gba_neutral` and `gbc_clear == gbc_neutral`.
- 13 face templates are identical between slot-mini `57fa101` and slot `07c4a33`.
- `label.ttf` is identical in slot and slot-mini.
- PIL confirmed all template sizes and the RGBA mode.

---

## Surprises the lead should verify

- **S1. fontdue is not bit-identical across CPU targets.**
  - x86 builds with SIMD differ from wasm32 and armv7 (scalar) by ±1 coverage on rare glyph pixels (§5.4).
  - Gate 1 run natively still passes, since both sides use SIMD.
  - But "same inputs give byte-identical PNGs" holds per target, not between the browser and a native x86 tool.
  - If any CI golden is made natively and checked in wasm, it needs a tolerance, or must be generated with the
    scalar path.
- **S2. Text layout uses whole-pixel tracking and a 1 px size step.**
  - A naive `×k` port can wrap a title differently from the device at 1000 px.
  - Decide whether to choose the layout at device scale and render it at `k`, or to choose at `k` with
    `px -= k` (§5.2).
- **S3. Glitter is a per-pixel hash.** Flecks are 1 px and tied to absolute coordinates. At 1000 px they must be
  scaled into `k×k` blocks, or gate 2's colour statistics will drift (§5.2).
- **S4. "Clear" art is not a separate asset.**
  - `gba_clear.png` and `gbc_clear.png` are byte copies of the neutral shells, and a GB clear cart uses
    `gb_neutral.png` (`ui/src/bitmaps.rs:233-240`).
  - Clear is only ×204 alpha plus the interior and board layers, so a lone `cart_face_with` for a clear or glitter
    cart is see-through. The 1000 px output needs the flattened stack (§2.9).
  - Glitter counts as clear (`ui/src/cart.rs:577`).
- **S5. The device's label cache drops alpha.**
  - On a cache hit, label art comes back with alpha 255 (`app/src/label_cache.rs:282-300`), but the first, uncached
    render uses the real alpha (`:105`).
  - A label PNG with transparency therefore looks different on the device after the first build. Decide which
    behaviour cart-art copies.
  - Labels exported from cart-art could be flattened to opaque, which matches the device's steady state.
- **S6. `gb_shell_of` ignores the GB/GBC folder.** A GBC-folder cart with an unreadable header renders Notched and
  DMG grey (`ui/src/cart.rs:115-127`; harness `gb_norom_gbcfolder`). This is device behaviour to keep, not a bug to
  fix silently.
- **S7. `cart_shadow` is not a drop shadow** (§2.10). The brief's soft drop shadow is new design work; there is
  nothing in slot-mini to match.
- **S8. Licences.**
  - The art's licence comes only from being in GPL repos. There is no explicit statement from the artist.
  - Nintendo trademarks are baked into the shell bitmaps.
- **S9. Archived ROMs.**
  - The device reads header bytes at fixed offsets of the **file**, even for `.zip` or `.7z` ROMs
    (`store/src/platform.rs:48-49`, `gb.rs:103-107`).
  - A zipped ROM's default shell and outline are therefore decided by archive bytes; in practice it is usually DMG
    and Notched, or the GBA default.
  - If cart-art unzips ROMs to read real headers, it will differ from the device for these carts. The file-formats
    report should decide.
- **S10. Unused code:**
  - `neutral_shell`, `dress`, `stamp_console`, `relief`, `CLEAR_RIM` and `LABEL_WELL` are unused in slot-mini.
  - `lettering_*.png` are unused.
  - `art.rs` `unpremultiply` is unused.
  - `decode_png_bytes`' `Indexed => None` branch never runs.
  - Do not port these into the face path. `neutral_shell` belongs to template generation.
- **S11. Upstream slot has moved on.**
  - At `07c4a33`, `cart_face_with` first tries a **handwritten** text label (`crate::hand`) when there is no art
    (`reference/slot/crates/slot-ui/src/cart.rs:356-410`).
  - slot also adds NDS shapes behind a feature.
  - The device to match is slot-mini `57fa101`, which has neither. Port from slot-mini, not from slot HEAD.
- **S12. Overlay also runs on pixels with alpha 0,** and their RGB is kept in the output buffer (`bleed` then
  overlay). A byte-exact gate catches any difference there, so port `bleed` exactly (§5.3).
