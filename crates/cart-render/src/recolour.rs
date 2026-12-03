// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/cart.rs (overlay, shell_face_of, fleck, lerp, clip_to_silhouette, CLEAR_ALPHA,
//   NEUTRAL)
// Changes: parameterised by scale k: the label box comes from `Geom`, and glitter flecks are evaluated at
//   (x / k, y / k) so each device fleck is a k × k block (01 §5.2); at k = 1 it is slot-mini's code path. The
//   shell template is passed in instead of read from `bitmaps`.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use crate::geom::Geom;
use crate::shell::{Finish, Shell};

/// How much of a clear shell is opaque: 80%.
pub const CLEAR_ALPHA: u8 = 204;

/// The neutral shell's flat plastic: 50% grey, the level that leaves the game's colour as it is.
const NEUTRAL: u8 = 128;

/// Photoshop's Overlay blend of one channel: the neutral shell is the base, the game's colour the blend.
pub fn overlay(base: u8, colour: u8) -> u8 {
    let (base, colour) = (i32::from(base), i32::from(colour));
    let out = if base >= i32::from(NEUTRAL) {
        colour + ((255 - colour) * (base - i32::from(NEUTRAL)) + 63) / 127
    } else {
        colour - (colour * (i32::from(NEUTRAL) - base) + 64) / i32::from(NEUTRAL)
    };
    out.clamp(0, 255) as u8
}

/// cart.rs `shell_face_of`: the neutral shell template `src` (straight RGBA at `g`'s size) recoloured by the
/// shell's colour everywhere but the label box (or everywhere when `bare`), clear shells at 80% alpha, glitter
/// flecks on top.
pub fn shell_face(g: &Geom, src: &[u8], shell: &Shell, bare: bool) -> Vec<u8> {
    let clear = shell.finish != Finish::Solid;
    assert_eq!(
        src.len(),
        (g.w * g.h * 4) as usize,
        "shell bitmap is not {}x{}",
        g.w,
        g.h
    );
    let mut rgba = src.to_vec();
    let (lx, ly, lw, lh) = g.label;
    for y in 0..g.h {
        for x in 0..g.w {
            let on_label = !bare && (lx..lx + lw).contains(&x) && (ly..ly + lh).contains(&y);
            let i = ((y * g.w + x) * 4) as usize;
            if !on_label {
                for c in 0..3 {
                    rgba[i + c] = overlay(rgba[i + c], shell.colour[c]);
                }
            }
            let own = u32::from(rgba[i + 3]);
            rgba[i + 3] = if on_label {
                255
            } else if clear {
                ((own * u32::from(CLEAR_ALPHA) + 127) / 255) as u8
            } else {
                own as u8
            };
        }
    }
    if shell.finish == Finish::Glitter {
        for y in 0..g.h {
            for x in 0..g.w {
                if !fleck(x / g.k, y / g.k) {
                    continue;
                }
                let i = ((y * g.w + x) * 4) as usize;
                if rgba[i + 3] == 0 {
                    continue;
                }
                let body = [rgba[i], rgba[i + 1], rgba[i + 2]];
                rgba[i..i + 3].copy_from_slice(&lerp(body, [0xff; 3], 100, 255));
                rgba[i + 3] = 255;
            }
        }
    }
    rgba
}

/// Whether the device pixel (x, y) holds a glitter fleck: a fixed hash, about 1 in 100.
pub fn fleck(x: u32, y: u32) -> bool {
    let mut h = x.wrapping_mul(0x9e37_79b9) ^ y.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2c1b_3c6d);
    h ^= h >> 12;
    h.is_multiple_of(100)
}

fn lerp(a: [u8; 3], b: [u8; 3], num: u32, den: u32) -> [u8; 3] {
    let mut out = [0u8; 3];
    for c in 0..3 {
        out[c] = ((a[c] as u32 * (den - num) + b[c] as u32 * num) / den) as u8;
    }
    out
}

/// cart.rs `clip_to_silhouette` (and the mask step of `gb_backing` and `cart_interior`).
pub fn clip(rgba: &mut [u8], mask: &[u8]) {
    for (px, cover) in rgba.chunks_exact_mut(4).zip(mask) {
        px[3] = ((px[3] as u32 * *cover as u32 + 127) / 255) as u8;
    }
}
