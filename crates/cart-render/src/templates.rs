// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/bitmaps.rs (load, bleed, crop_centre, scale, shell_asset, the cart templates)
//   crates/slot-mini-ui/src/silhouette.rs (masks are the alpha of gba_cart, gb_cart and gbc_cart)
// Changes: templates come in sets at a scale k. The device set (k = 1) embeds slot-mini's own PNGs from the
//   submodule and loads them exactly as bitmaps.rs does. The k = 3 set embeds the PNGs `build.rs` makes with
//   crates/cart-templates (DECISIONS D5). Only the cart layers are kept (no slot chrome, chips or stickers).
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use std::sync::OnceLock;

use crate::geom::Mould;
use crate::label::decode_png_bytes;

/// The 13 template images the cart pipeline uses, named as in `reference/slot-mini/assets/`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Asset {
    GbaCart,
    GbCart,
    GbcCart,
    GbaNeutral,
    GbNeutral,
    GbcNeutral,
    GbaClear,
    GbcClear,
    GbaInterior,
    GbInterior,
    GbcInterior,
    Board,
    GbBoard,
}

pub const ASSETS: [Asset; 13] = [
    Asset::GbaCart,
    Asset::GbCart,
    Asset::GbcCart,
    Asset::GbaNeutral,
    Asset::GbNeutral,
    Asset::GbcNeutral,
    Asset::GbaClear,
    Asset::GbcClear,
    Asset::GbaInterior,
    Asset::GbInterior,
    Asset::GbcInterior,
    Asset::Board,
    Asset::GbBoard,
];

impl Asset {
    pub const fn name(self) -> &'static str {
        match self {
            Asset::GbaCart => "gba_cart",
            Asset::GbCart => "gb_cart",
            Asset::GbcCart => "gbc_cart",
            Asset::GbaNeutral => "gba_neutral",
            Asset::GbNeutral => "gb_neutral",
            Asset::GbcNeutral => "gbc_neutral",
            Asset::GbaClear => "gba_clear",
            Asset::GbcClear => "gbc_clear",
            Asset::GbaInterior => "gba_interior",
            Asset::GbInterior => "gb_interior",
            Asset::GbcInterior => "gbc_interior",
            Asset::Board => "board",
            Asset::GbBoard => "gb_board",
        }
    }

    /// Which device size the asset is drawn at (bitmaps.rs: BOARD_W/H is the GBA cart's size).
    pub const fn mould(self) -> Mould {
        match self {
            Asset::GbaCart
            | Asset::GbaNeutral
            | Asset::GbaClear
            | Asset::GbaInterior
            | Asset::Board => Mould::Gba,
            Asset::GbCart | Asset::GbNeutral | Asset::GbInterior | Asset::GbBoard => Mould::Notched,
            Asset::GbcCart | Asset::GbcNeutral | Asset::GbcClear | Asset::GbcInterior => {
                Mould::Rounded
            }
        }
    }

    /// The silhouette for a mould (silhouette.rs).
    pub const fn mask_of(mould: Mould) -> Asset {
        match mould {
            Mould::Gba => Asset::GbaCart,
            Mould::Notched => Asset::GbCart,
            Mould::Rounded => Asset::GbcCart,
        }
    }

    /// bitmaps.rs `shell_asset`. There is no Game Boy clear file: a clear Game Boy pak uses the neutral shell.
    pub const fn shell(mould: Mould, clear: bool) -> Asset {
        match (mould, clear) {
            (Mould::Gba, false) => Asset::GbaNeutral,
            (Mould::Notched, _) => Asset::GbNeutral,
            (Mould::Rounded, false) => Asset::GbcNeutral,
            (Mould::Gba, true) => Asset::GbaClear,
            (Mould::Rounded, true) => Asset::GbcClear,
        }
    }

    /// cart.rs `cart_interior`.
    pub const fn interior(mould: Mould) -> Asset {
        match mould {
            Mould::Gba => Asset::GbaInterior,
            Mould::Notched => Asset::GbInterior,
            Mould::Rounded => Asset::GbcInterior,
        }
    }

    /// cart.rs `cart_backing`.
    pub const fn board(mould: Mould) -> Asset {
        match mould {
            Mould::Gba => Asset::Board,
            Mould::Notched | Mould::Rounded => Asset::GbBoard,
        }
    }

    const fn index(self) -> usize {
        self as usize
    }
}

macro_rules! device_png {
    ($name:literal) => {
        include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../reference/slot-mini/assets/",
            $name,
            ".png"
        ))
    };
}

/// slot-mini's own templates (k = 1), in `ASSETS` order.
pub const DEVICE_PNGS: [&[u8]; 13] = [
    device_png!("gba_cart"),
    device_png!("gb_cart"),
    device_png!("gbc_cart"),
    device_png!("gba_neutral"),
    device_png!("gb_neutral"),
    device_png!("gbc_neutral"),
    device_png!("gba_clear"),
    device_png!("gbc_clear"),
    device_png!("gba_interior"),
    device_png!("gb_interior"),
    device_png!("gbc_interior"),
    device_png!("board"),
    device_png!("gb_board"),
];

/// The scale at which the 1000 px output is composed (DECISIONS D5).
pub const HIRES_K: u32 = 3;

macro_rules! hires_png {
    ($name:literal) => {
        include_bytes!(concat!(env!("OUT_DIR"), "/templates/", $name, "@3x.png"))
    };
}

/// The k = 3 set made by build.rs (DECISIONS D5), in `ASSETS` order. An empty entry means "byte-identical
/// source to another asset" (`alias`).
pub const HIRES_PNGS: [&[u8]; 13] = [
    hires_png!("gba_cart"),
    hires_png!("gb_cart"),
    hires_png!("gbc_cart"),
    hires_png!("gba_neutral"),
    hires_png!("gb_neutral"),
    hires_png!("gbc_neutral"),
    hires_png!("gba_clear"),
    hires_png!("gbc_clear"),
    hires_png!("gba_interior"),
    hires_png!("gb_interior"),
    hires_png!("gbc_interior"),
    hires_png!("board"),
    hires_png!("gb_board"),
];

/// The source asset an empty k = 3 entry stands for: the clear shells are byte-identical to the neutral
/// ones at 57fa101 (01 §6), so build.rs writes them once.
const fn alias(asset: Asset) -> Asset {
    match asset {
        Asset::GbaClear => Asset::GbaNeutral,
        Asset::GbcClear => Asset::GbcNeutral,
        other => other,
    }
}

/// A set of cart templates at one scale, decoded on first use.
pub struct TemplateSet {
    pub k: u32,
    pngs: &'static [&'static [u8]; 13],
    rgba: [OnceLock<Vec<u8>>; 13],
    masks: [OnceLock<Vec<u8>>; 3],
}

impl TemplateSet {
    const fn new(k: u32, pngs: &'static [&'static [u8]; 13]) -> TemplateSet {
        TemplateSet {
            k,
            pngs,
            rgba: [const { OnceLock::new() }; 13],
            masks: [const { OnceLock::new() }; 3],
        }
    }

    /// The asset as straight RGBA at `k ×` its device size, loaded as bitmaps.rs `load` does.
    pub fn rgba(&self, asset: Asset) -> &[u8] {
        let bytes = self.pngs[asset.index()];
        if bytes.is_empty() {
            return self.rgba(alias(asset));
        }
        self.rgba[asset.index()].get_or_init(|| {
            let g = asset.mould().at(self.k);
            load(bytes, g.w, g.h)
        })
    }

    /// The silhouette mask (one alpha byte per pixel) for a mould.
    pub fn mask(&self, mould: Mould) -> &[u8] {
        let i = match mould {
            Mould::Gba => 0,
            Mould::Notched => 1,
            Mould::Rounded => 2,
        };
        self.masks[i].get_or_init(|| {
            self.rgba(Asset::mask_of(mould))
                .iter()
                .skip(3)
                .step_by(4)
                .copied()
                .collect()
        })
    }
}

/// slot-mini's own templates.
pub fn device() -> &'static TemplateSet {
    static SET: TemplateSet = TemplateSet::new(1, &DEVICE_PNGS);
    &SET
}

/// The k = 3 templates for the 1000 px output.
pub fn hires() -> &'static TemplateSet {
    static SET: TemplateSet = TemplateSet::new(HIRES_K, &HIRES_PNGS);
    &SET
}

/// bitmaps.rs `load`: decode, fit to `w × h` (centre crop when only wider, else nearest), then bleed.
pub fn load(bytes: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (mut rgba, sw, sh) = decode_png_bytes(bytes).expect("a template png decodes");
    if sh == h && sw > w {
        rgba = crop_centre(&rgba, sw, sh, w);
    } else if (sw, sh) != (w, h) {
        rgba = scale(&rgba, sw, sh, w, h);
    }
    // Transparent pixels are often stored as white; keep a neighbour's colour under them instead.
    bleed(&mut rgba, w, h);
    rgba
}

/// Copy an opaque neighbour's colour into each transparent pixel, leaving its alpha at 0.
pub fn bleed(rgba: &mut [u8], w: u32, h: u32) {
    let src = rgba.to_vec();
    let (w, h) = (w as i32, h as i32);
    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            if src[i + 3] != 0 {
                continue;
            }
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let (nx, ny) = (x + dx, y + dy);
                if nx < 0 || ny < 0 || nx >= w || ny >= h {
                    continue;
                }
                let n = ((ny * w + nx) * 4) as usize;
                if src[n + 3] == 0 {
                    continue;
                }
                rgba[i..i + 3].copy_from_slice(&src[n..n + 3]);
                break;
            }
        }
    }
}

fn crop_centre(src: &[u8], sw: u32, sh: u32, w: u32) -> Vec<u8> {
    let left = ((sw - w) / 2) as usize;
    let mut out = Vec::with_capacity((w * sh * 4) as usize);
    for row in src.chunks_exact(sw as usize * 4) {
        out.extend_from_slice(&row[left * 4..(left + w as usize) * 4]);
    }
    out
}

fn scale(src: &[u8], sw: u32, sh: u32, w: u32, h: u32) -> Vec<u8> {
    let mut out = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        let sy = y * sh / h;
        for x in 0..w {
            let sx = x * sw / w;
            let from = ((sy * sw + sx) * 4) as usize;
            let to = ((y * w + x) * 4) as usize;
            out[to..to + 4].copy_from_slice(&src[from..from + 4]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_loads_at_its_scale() {
        for set in [device(), hires()] {
            for asset in ASSETS {
                let g = asset.mould().at(set.k);
                assert_eq!(
                    set.rgba(asset).len(),
                    (g.w * g.h * 4) as usize,
                    "{} at k = {}",
                    asset.name(),
                    set.k
                );
            }
            for mould in [Mould::Gba, Mould::Notched, Mould::Rounded] {
                let g = mould.at(set.k);
                assert_eq!(set.mask(mould).len(), (g.w * g.h) as usize);
            }
        }
    }

    #[test]
    fn the_clear_shells_fall_back_to_the_neutral_ones() {
        assert!(HIRES_PNGS[Asset::GbaClear.index()].is_empty());
        assert_eq!(
            hires().rgba(Asset::GbaClear),
            hires().rgba(Asset::GbaNeutral)
        );
        assert_eq!(
            hires().rgba(Asset::GbcClear),
            hires().rgba(Asset::GbcNeutral)
        );
        assert_eq!(
            device().rgba(Asset::GbaClear),
            device().rgba(Asset::GbaNeutral)
        );
    }
}
