// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/cart.rs (cart_interior, cart_backing, gb_backing, shows_interior)
//   crates/slot-mini/src/studio_ui.rs:1136-1158 (`tilted`: interior and board under a clear face, drawn with
//   premultiplied `draw_over`)
// Changes: parameterised by scale k with a template set; the flatten stops before slot-mini's resize and tilt
//   (the layers are all the face's size, so their resize is the identity).
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use crate::canvas::Sprite;
use crate::face::CartFace;
use crate::geom::Mould;
use crate::recolour::{clip, overlay, CLEAR_ALPHA};
use crate::shell::{Finish, Shell};
use crate::templates::{Asset, TemplateSet};

/// cart.rs `shows_interior`: any clear (translucent or glitter) cart.
pub fn shows_interior(shell: &Shell) -> bool {
    shell.finish != Finish::Solid
}

/// cart.rs `cart_interior`: the back plastic, overlaid with the cart's colour at 80% opacity. GB and GBC paks
/// are cut to their outline first; the GBA interior is not.
pub fn cart_interior(set: &TemplateSet, mould: Mould, colour: [u8; 3]) -> CartFace {
    let g = mould.at(set.k);
    let mask = mould.is_gb().then(|| set.mask(mould));
    let mut rgba = set.rgba(Asset::interior(mould)).to_vec();
    for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
        if let Some(mask) = mask {
            px[3] = ((px[3] as u32 * mask[i] as u32 + 127) / 255) as u8;
        }
        if px[3] == 0 {
            continue;
        }
        for c in 0..3 {
            px[c] = overlay(px[c], colour[c]);
        }
        px[3] = ((u32::from(px[3]) * u32::from(CLEAR_ALPHA) + 127) / 255) as u8;
    }
    CartFace {
        rgba,
        w: g.w,
        h: g.h,
    }
}

/// cart.rs `cart_backing`: the board under a clear shell; GB and GBC paks cut to their outline.
pub fn cart_backing(set: &TemplateSet, mould: Mould) -> CartFace {
    let g = mould.at(set.k);
    let mut rgba = set.rgba(Asset::board(mould)).to_vec();
    if mould.is_gb() {
        clip(&mut rgba, set.mask(mould));
    }
    CartFace {
        rgba,
        w: g.w,
        h: g.h,
    }
}

/// The face as the studio and shelf show it: for a clear cart, the interior and then the board drawn first
/// and the face over them (studio_ui.rs `tilted`, before its resize and tilt). Premultiplied.
pub fn flatten(set: &TemplateSet, mould: Mould, shell: &Shell, face: &CartFace) -> Sprite {
    let mut flat = Sprite::new(face.w, face.h);
    if shows_interior(shell) {
        for layer in [
            cart_interior(set, mould, shell.colour),
            cart_backing(set, mould),
        ] {
            let s = Sprite::from_rgba(layer.w, layer.h, &layer.rgba).resized(face.w, face.h);
            flat.draw_over(&s, 0, 0);
        }
    }
    flat.draw_over(&Sprite::from_rgba(face.w, face.h, &face.rgba), 0, 0);
    flat
}
