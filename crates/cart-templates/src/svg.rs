// Ported from slot (https://github.com/BrandonKowalski/slot) at 07c4a33:
//   crates/slot-ui/examples/raster_templates.rs (render_text, the GB -> GBC alpha copy in main, write_png)
// Changes: renders at k × the device size; the SVG text is passed in and checked against a pinned sha256; the
//   GBC copy starts at row 30·k; PNGs are encoded to memory.
// Copyright (C) Brandon Kowalski and slot contributors. GPL-3.0-or-later.

use sha2::{Digest, Sha256};

/// One silhouette master: the template it makes, its SVG in `reference/slot/crates/slot-ui/assets/`, the
/// device size (slot-mini bitmaps.rs) and the SVG's pinned sha256 at slot 07c4a33.
pub struct MaskSvg {
    pub name: &'static str,
    pub file: &'static str,
    pub w: u32,
    pub h: u32,
    pub sha256: &'static str,
}

/// The three cart outlines (02 §1, §4.2). A slot bump that moves the geometry fails the hash check.
pub const MASK_SVGS: [MaskSvg; 3] = [
    MaskSvg {
        name: "gba_cart",
        file: "cart.svg",
        w: 360,
        h: 212,
        sha256: "b6ead7d1c853ec8fdd9230115a0c73fbd39199ee570b5b16275081ee668bdc91",
    },
    MaskSvg {
        name: "gb_cart",
        file: "gb_cart.svg",
        w: 312,
        h: 337,
        sha256: "4b2467a0d89e537d00483611358e1b94c979a2f600c825d02dfb0fd721f3eb75",
    },
    MaskSvg {
        name: "gbc_cart",
        file: "gbc_cart.svg",
        w: 312,
        h: 337,
        sha256: "e42321a561c085cfc1d9682fbb21801142990f672fb1a67bd6a864ca7ec5f299",
    },
];

/// The first row (at device scale) from which the rounded mould's alpha is copied from the notched one.
pub const GBC_COPY_FROM_ROW: u32 = 30;

/// The lower-case hex sha256 of some bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// raster_templates.rs `render_text`: rasterise an SVG to `w × h` straight RGBA, stretched to its viewBox.
pub fn render_text(svg: &str, w: u32, h: u32) -> Vec<u8> {
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default()).expect("svg");
    let mut pixmap = resvg::tiny_skia::Pixmap::new(w, h).expect("pixmap");
    let size = tree.size();
    let scale =
        resvg::tiny_skia::Transform::from_scale(w as f32 / size.width(), h as f32 / size.height());
    resvg::render(&tree, scale, &mut pixmap.as_mut());
    let mut rgba = pixmap.data().to_vec();
    for px in rgba.chunks_exact_mut(4) {
        let a = px[3];
        if a == 0 || a == 255 {
            continue;
        }
        for c in &mut px[..3] {
            *c = ((*c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8;
        }
    }
    rgba
}

/// The three masks at `k ×` device size, from the SVG sources in slot's order (gba, gb, gbc). Returns the
/// RGBA images and the number of pixels the GB → GBC alpha copy changed (0 with resvg 0.48.1, 02 §2).
pub fn render_masks(svgs: [&str; 3], k: u32) -> ([Vec<u8>; 3], usize) {
    let [gba, gb, gbc] = svgs;
    let size = |m: &MaskSvg| (m.w * k, m.h * k);
    let (w, h) = size(&MASK_SVGS[0]);
    let gba = render_text(gba, w, h);
    let (w, h) = size(&MASK_SVGS[1]);
    let gb = render_text(gb, w, h);
    let mut gbc = render_text(gbc, w, h);
    // The two moulds share one body below the shoulder; its antialiasing has to agree.
    let mut changed = 0;
    for y in GBC_COPY_FROM_ROW * k..h {
        for x in 0..w {
            let i = ((y * w + x) * 4 + 3) as usize;
            changed += usize::from(gbc[i] != gb[i]);
            gbc[i] = gb[i];
        }
    }
    ([gba, gb, gbc], changed)
}

/// raster_templates.rs `write_png`, to memory: RGBA8 with the png crate's default settings.
pub fn encode_png(rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header()
        .expect("png header")
        .write_image_data(rgba)
        .expect("png data");
    out
}
