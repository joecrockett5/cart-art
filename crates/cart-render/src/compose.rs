//! The square output, S × S with S = 1000 by default (ARCHITECTURE §6.2 steps 6–8, DECISIONS D9, D15). New code:
//! slot-mini has no canvas composition or soft shadow (its `cart_shadow` is the mask filled black, 01 §2.10).
//!
//! - Size: S is one of the sizes the app offers (200–1000 px); padding is given in px at S = 1000 and scales with
//!   S: `p = round(padding × S / 1000)`. At S = 1000 every step below is the original 1000 px one.
//! - Fit: the flattened k = 3 face is box-downscaled (`Sprite::resized`, premultiplied) so its longer side is
//!   `F = round(fill / 100 × (S − 2p))`, then placed at `floor((S − w) / 2)`, `floor((S − h) / 2)`.
//! - Shadow: the placed cart's alpha, offset down by `round(0.012 F)`, blurred by three box blurs approximating a
//!   Gaussian of σ = 0.02 F, black, scaled by `strength / 100`, under the cart. Within `round(σ)` px of the canvas
//!   edge the shadow's alpha ramps linearly to zero (per axis), so a tail that reaches past the edge fades out
//!   inside the image instead of being cut off there.
//! - Background: transparent by default; with a colour set, the composed canvas (shadow and cart) is drawn over
//!   an opaque fill of that colour, so every pixel is opaque (DECISIONS D18).
//! - PNG: RGBA8 with fixed encoder settings.
//!
//! Integer maths throughout except the box widths, which come from IEEE-exact `sqrt` and `round`.

use crate::canvas::Sprite;

/// The default and largest output canvas side (`OUTPUT_SIZE` in web/src/types.ts).
pub const SIZE: u32 = 1000;

/// The smallest canvas side the renderer draws; smaller requests clamp to it.
pub const MIN_SIZE: u32 = 64;

/// The render settings that change the image (`Settings` in web/src/types.ts, less the art host).
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Compose {
    /// The canvas side in px: 64–1000 (`sizePx`; the app offers `OUTPUT_SIZES`).
    pub size: u32,
    /// Longer side of the cart as a percentage of the inner canvas: 50–100.
    pub fill_percent: f64,
    /// Margin on each side before `fill_percent` applies: 0–200 px at size 1000, scaled with the size.
    pub padding_px: u32,
    pub shadow: bool,
    /// 0–100.
    pub shadow_strength: u32,
    /// The colour behind the cart and shadow, straight RGB; `None` is transparent (`background` in Settings).
    pub background: Option<[u8; 3]>,
}

impl Default for Compose {
    /// `DEFAULT_SETTINGS`: 1000 px, fill 90%, padding 0, shadow on at 40, transparent background.
    fn default() -> Compose {
        Compose {
            size: SIZE,
            fill_percent: 90.0,
            padding_px: 0,
            shadow: true,
            shadow_strength: 40,
            background: None,
        }
    }
}

impl Compose {
    /// The settings clamped to their documented ranges (a NaN fill is the default).
    pub fn clamped(self) -> Compose {
        let fill = if self.fill_percent.is_nan() {
            90.0
        } else {
            self.fill_percent.clamp(50.0, 100.0)
        };
        Compose {
            size: self.size.clamp(MIN_SIZE, SIZE),
            fill_percent: fill,
            padding_px: self.padding_px.min(200),
            shadow: self.shadow,
            shadow_strength: self.shadow_strength.min(100),
            background: self.background,
        }
    }

    /// The padding in output pixels: `padding_px` is in px at size 1000, so it scales with the canvas (half up).
    pub fn padding(&self) -> u32 {
        let s = self.clamped();
        (s.padding_px * s.size + SIZE / 2) / SIZE
    }

    /// The fit size F: the cart's longer side in output pixels.
    pub fn fit(&self) -> u32 {
        let s = self.clamped();
        let inner = f64::from(s.size - 2 * s.padding());
        (s.fill_percent / 100.0 * inner).round() as u32
    }
}

/// The cart's size after the fit: the longer side becomes `f`, the other keeps the aspect (rounded half up).
pub fn fitted(w: u32, h: u32, f: u32) -> (u32, u32) {
    if w >= h {
        (
            f,
            ((u64::from(h) * u64::from(f) + u64::from(w) / 2) / u64::from(w)).max(1) as u32,
        )
    } else {
        (
            ((u64::from(w) * u64::from(f) + u64::from(h) / 2) / u64::from(h)).max(1) as u32,
            f,
        )
    }
}

/// Box widths for three passes approximating a Gaussian of `sigma` (Kovesi, "Fast almost-Gaussian filtering",
/// 2010): `m` passes of the lower odd width `wl`, the rest of `wl + 2`.
pub fn shadow_boxes(sigma: f64) -> [u32; 3] {
    const N: f64 = 3.0;
    let ideal = (12.0 * sigma * sigma / N + 1.0).sqrt();
    let mut wl = ideal.floor() as i64;
    if wl % 2 == 0 {
        wl -= 1;
    }
    let wl = wl.max(1);
    let wu = wl + 2;
    let wlf = wl as f64;
    let m = ((12.0 * sigma * sigma - N * wlf * wlf - 4.0 * N * wlf - 3.0 * N) / (-4.0 * wlf - 4.0))
        .round();
    let m = m.clamp(0.0, N) as usize;
    std::array::from_fn(|i| if i < m { wl as u32 } else { wu as u32 })
}

/// One box blur of odd width `w` along rows (`stride` 1) or columns, with zero outside the buffer. Values are
/// alpha × 256; each output rounds half up.
fn box_pass(buf: &mut [u32], bw: usize, bh: usize, w: u32, rows: bool) {
    let r = (w / 2) as usize;
    let (lines, len) = if rows { (bh, bw) } else { (bw, bh) };
    let at = |line: usize, i: usize| if rows { line * bw + i } else { i * bw + line };
    let mut line_buf = vec![0u32; len];
    for line in 0..lines {
        for (i, v) in line_buf.iter_mut().enumerate() {
            *v = buf[at(line, i)];
        }
        let mut sum: u32 = line_buf[..r.min(len)].iter().sum();
        for i in 0..len {
            if i + r < len {
                sum += line_buf[i + r];
            }
            buf[at(line, i)] = (sum + w / 2) / w;
            if i >= r {
                sum -= line_buf[i - r];
            }
        }
    }
}

/// The shadow's alpha on the canvas, 0..=255: the cart's alpha at (x, y + offset), blurred, scaled by strength.
fn shadow_alpha(cart: &Sprite, x: u32, y: u32, size: u32, f: u32, strength: u32) -> Vec<u8> {
    let offset = (12 * f + 500) / 1000;
    let boxes = shadow_boxes(f64::from(f) / 50.0);
    // Blur on a buffer with room for the spread on every side, so nothing is lost at the canvas edge.
    let margin = boxes.iter().map(|w| w / 2).sum::<u32>() as usize;
    let side = size as usize;
    let bw = side + 2 * margin;
    let bh = side + 2 * margin + offset as usize;
    let mut buf = vec![0u32; bw * bh];
    for cy in 0..cart.h as usize {
        let row = (y as usize + offset as usize + cy + margin) * bw + x as usize + margin;
        for cx in 0..cart.w as usize {
            buf[row + cx] = (cart.px[cy * cart.w as usize + cx] >> 24) * 256;
        }
    }
    for w in boxes {
        box_pass(&mut buf, bw, bh, w, true);
        box_pass(&mut buf, bw, bh, w, false);
    }
    // The blur reaches further than a portrait cart's 5% margin, so the tail would stop at the canvas edge. Fade
    // it to zero over the last round(σ) px of each side instead: the edge pixels are clear and the cart keeps its
    // size and place.
    let width = fade_width(f);
    let fade = edge_fade(size, width);
    let mut out = vec![0u8; side * side];
    for oy in 0..side {
        let row = (oy + margin) * bw + margin;
        let wy = fade[oy];
        for ox in 0..side {
            let v = buf[row + ox];
            let a = ((v * strength + 128 * 100) / (256 * 100)).min(255);
            out[oy * side + ox] = fade_alpha(a, fade[ox], wy, width) as u8;
        }
    }
    out
}

/// The fade width: σ = 0.02 F rounded, at least 1 px.
fn fade_width(f: u32) -> u32 {
    ((f + 25) / 50).max(1)
}

/// Per-pixel weights along one side of the canvas, 0..=width: the distance to the nearer edge, capped at the
/// fade width. The outermost pixel weighs 0.
fn edge_fade(size: u32, width: u32) -> Vec<u32> {
    (0..size).map(|i| i.min(size - 1 - i).min(width)).collect()
}

/// `a × wx × wy / width²`, rounded half up.
fn fade_alpha(a: u32, wx: u32, wy: u32, width: u32) -> u32 {
    let full = width * width;
    if wx * wy == full {
        return a;
    }
    (a * wx * wy + full / 2) / full
}

/// Place a flattened face (premultiplied, any scale) on the S × S canvas: fit, centre, shadow, background.
/// Returns the premultiplied canvas.
pub fn compose(face: &Sprite, settings: Compose) -> Sprite {
    let s = settings.clamped();
    let size = s.size;
    let f = s.fit();
    let (w, h) = fitted(face.w, face.h, f);
    let cart = face.resized(w, h);
    let (x, y) = ((size - w) / 2, (size - h) / 2);
    let mut canvas = Sprite::new(size, size);
    if s.shadow && s.shadow_strength > 0 {
        let alpha = shadow_alpha(&cart, x, y, size, f, s.shadow_strength);
        for (p, a) in canvas.px.iter_mut().zip(alpha) {
            *p = u32::from(a) << 24;
        }
    }
    canvas.draw_over(&cart, x as i32, y as i32);
    match s.background {
        None => canvas,
        Some([r, g, b]) => {
            let mut filled = Sprite::new(size, size);
            filled
                .px
                .fill(0xFF00_0000 | u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b));
            filled.draw_over(&canvas, 0, 0);
            filled
        }
    }
}

/// Encode straight RGBA8 as a PNG with fixed settings: no ancillary chunks, default compression, adaptive
/// filtering (all deterministic in png =0.17.16).
pub fn encode_png(rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Default);
        enc.set_filter(png::FilterType::Sub);
        enc.set_adaptive_filter(png::AdaptiveFilterType::Adaptive);
        enc.write_header()
            .expect("a PNG header writes into a Vec")
            .write_image_data(rgba)
            .expect("PNG data writes into a Vec");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_follows_d9() {
        assert_eq!(Compose::default().fit(), 900);
        let c = Compose {
            fill_percent: 75.0,
            padding_px: 50,
            ..Compose::default()
        };
        assert_eq!(c.fit(), 675);
        // Out of range values clamp.
        let c = Compose {
            fill_percent: 400.0,
            padding_px: 999,
            ..Compose::default()
        };
        assert_eq!(c.fit(), 600);
        assert_eq!(fitted(1080, 636, 900), (900, 530));
        assert_eq!(fitted(936, 1011, 900), (833, 900));
    }

    #[test]
    fn the_boxes_match_kovesi() {
        // σ = 18 (F = 900): ideal width √1297 ≈ 36.01 → 35/37, m = round(1.5) = 2.
        assert_eq!(shadow_boxes(18.0), [35, 35, 37]);
        // The variance of the three boxes is close to σ².
        for sigma in [5.0, 10.0, 13.5, 18.0, 20.0] {
            let var: f64 = shadow_boxes(sigma)
                .iter()
                .map(|&w| (f64::from(w * w) - 1.0) / 12.0)
                .sum();
            assert!(
                (var.sqrt() - sigma).abs() < 0.6,
                "σ {sigma}: {}",
                var.sqrt()
            );
        }
    }

    #[test]
    fn a_box_pass_keeps_mass_and_symmetry() {
        let (bw, bh) = (21usize, 1usize);
        let mut buf = vec![0u32; bw];
        buf[10] = 255 * 256 * 5;
        box_pass(&mut buf, bw, bh, 5, true);
        assert_eq!(&buf[8..13], &[255 * 256; 5]);
        assert_eq!(buf.iter().filter(|&&v| v > 0).count(), 5);
    }

    #[test]
    fn the_cart_is_centred_over_its_shadow() {
        let mut face = Sprite::new(30, 20);
        face.px.fill(0xFF00_00FF);
        let out = compose(&face, Compose::default());
        // 900 × 600 at (50, 200): the cart's corners are opaque blue, outside is shadow or clear.
        let at = |x: u32, y: u32| out.px[(y * SIZE + x) as usize];
        assert_eq!(at(50, 200), 0xFF00_00FF);
        assert_eq!(at(949, 799), 0xFF00_00FF);
        assert!(at(49, 200) >> 24 < 255);
        // The shadow is below the cart (offset 11), not above.
        assert!(at(500, 805) >> 24 > at(500, 194) >> 24);
        assert_eq!(at(0, 0), 0);
        let none = compose(
            &face,
            Compose {
                shadow: false,
                ..Compose::default()
            },
        );
        assert_eq!(none.px[(805 * SIZE + 500) as usize], 0);
    }

    #[test]
    fn a_background_colour_fills_every_pixel() {
        let mut face = Sprite::new(30, 20);
        face.px.fill(0xFF00_00FF);
        let clear = compose(&face, Compose::default());
        let out = compose(
            &face,
            Compose {
                background: Some([0x12, 0x34, 0x56]),
                ..Compose::default()
            },
        );
        assert!(out.px.iter().all(|&p| p >> 24 == 255));
        let at = |x: u32, y: u32| out.px[(y * SIZE + x) as usize];
        // Clear canvas is the colour, the cart is untouched, and the shadow darkens the colour under it.
        assert_eq!(at(0, 0), 0xFF12_3456);
        assert_eq!(at(50, 200), 0xFF00_00FF);
        let shade = at(500, 805);
        assert!(shade != 0xFF12_3456 && shade & 0xFF < 0x56);
        // The same as drawing the transparent output over the colour.
        let mut expect = Sprite::new(SIZE, SIZE);
        expect.px.fill(0xFF12_3456);
        expect.draw_over(&clear, 0, 0);
        assert_eq!(out, expect);
        // A colour set with a smaller canvas fills that canvas.
        let small = compose(
            &face,
            Compose {
                size: 200,
                background: Some([255, 255, 255]),
                ..Compose::default()
            },
        );
        assert_eq!(small.px.len(), 200 * 200);
        assert_eq!(small.px[0], 0xFFFF_FFFF);
    }

    #[test]
    fn the_shadow_fades_out_inside_the_canvas() {
        // A portrait cart at fill 90: 50 px above and below, less than the shadow's offset plus blur reach.
        let mut face = Sprite::new(20, 30);
        face.px.fill(0xFF00_00FF);
        let out = compose(
            &face,
            Compose {
                shadow_strength: 100,
                ..Compose::default()
            },
        );
        let at = |x: u32, y: u32| out.px[(y * SIZE + x) as usize] >> 24;
        for i in 0..SIZE {
            for (x, y) in [(i, 0), (i, SIZE - 1), (0, i), (SIZE - 1, i)] {
                assert_eq!(at(x, y), 0, "({x}, {y})");
            }
        }
        // The tail is still there just inside the fade, and the cart is untouched: 600 × 900 at (200, 50).
        assert!(at(500, 980) > 0);
        assert_eq!(out.px[(50 * SIZE + 200) as usize], 0xFF00_00FF);
        assert_eq!(out.px[(949 * SIZE + 799) as usize], 0xFF00_00FF);
        // The fade is 18 px at F = 900 and leaves the shadow alone further in.
        assert_eq!(fade_width(900), 18);
        assert_eq!(
            edge_fade(SIZE, 18)[..20],
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 18]
        );
        assert_eq!(fade_alpha(200, 18, 18, 18), 200);
        assert_eq!(fade_alpha(200, 9, 18, 18), 100);
        assert_eq!(fade_alpha(255, 0, 18, 18), 0);
    }

    #[test]
    fn smaller_canvases_scale_padding_fit_and_shadow() {
        let at = |size, padding_px| Compose {
            size,
            padding_px,
            ..Compose::default()
        };
        // At 1000 nothing changes; the padding is px at 1000 and scales half up.
        assert_eq!(at(1000, 37).padding(), 37);
        assert_eq!(at(500, 37).padding(), 19);
        assert_eq!(at(256, 100).padding(), 26);
        assert_eq!(at(500, 0).fit(), 450);
        assert_eq!(at(500, 50).fit(), 405);
        assert_eq!(at(200, 0).fit(), 180);
        // Out of range sizes clamp.
        assert_eq!(at(10, 0).clamped().size, MIN_SIZE);
        assert_eq!(at(4000, 0).clamped().size, SIZE);

        let mut face = Sprite::new(30, 20);
        face.px.fill(0xFF00_00FF);
        let out = compose(&face, at(500, 0));
        assert_eq!((out.w, out.h), (500, 500));
        // 450 × 300 at (25, 100), shadow below it, edges clear.
        let px = |x: u32, y: u32| out.px[(y * 500 + x) as usize];
        assert_eq!(px(25, 100), 0xFF00_00FF);
        assert_eq!(px(474, 399), 0xFF00_00FF);
        assert!(px(250, 402) >> 24 > 0);
        assert_eq!(px(0, 0), 0);
        for i in 0..500 {
            assert_eq!(px(i, 499) >> 24, 0);
        }
    }
}
