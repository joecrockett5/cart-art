// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/cart.rs (CartFace, cart_face_with, bare_face, text_label, generated_label, ink,
//   paste_label, label_colour, label_text, clean_label, hsv_to_rgb, PAD, MAX_LINES, MIN_PX)
// Changes: parameterised by scale k with a template set; the text label's layout is chosen at device scale and
//   drawn at k (DECISIONS D8); label art arrives as PNG bytes and is covered straight to the scaled box; a
//   cart is (mould, shell, stem) instead of a `Cart`.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use crate::geom::{Geom, Mould};
use crate::label::cover_bytes;
use crate::recolour::{clip, shell_face};
use crate::shell::{Finish, Shell};
use crate::templates::{Asset, TemplateSet};
use crate::text;

const PAD: u32 = 10;
const MAX_LINES: usize = 3;
const MIN_PX: f32 = 10.0;

/// A cart image: straight RGBA, `w × h`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CartFace {
    pub rgba: Vec<u8>,
    pub w: u32,
    pub h: u32,
}

/// What goes in the label well.
#[derive(Copy, Clone, Debug)]
pub enum LabelArt<'a> {
    /// Encoded label art; the device decodes PNG only. Art that does not decode gets the text label, as
    /// slot-mini's `cart_face` does when `art::cover` fails.
    Png(&'a [u8]),
    /// The generated text label.
    Text,
    /// No label: slot-mini's `bare_face`.
    None,
}

/// cart.rs `cart_face_with` (and `bare_face` for `LabelArt::None`) at the set's scale.
pub fn cart_face(
    set: &TemplateSet,
    mould: Mould,
    shell: &Shell,
    stem: &str,
    label: LabelArt,
) -> CartFace {
    let g = mould.at(set.k);
    if let LabelArt::None = label {
        return bare_face(set, mould, shell);
    }
    let mut face = shell_face(
        &g,
        set.rgba(Asset::shell(mould, shell.finish != Finish::Solid)),
        shell,
        false,
    );
    let (_, _, lw, lh) = g.label;
    let art = match label {
        LabelArt::Png(bytes) => cover_bytes(bytes, lw, lh),
        _ => None,
    };
    let label = match art {
        Some(rgba) => rgba,
        None => {
            let title = clean_label(stem);
            generated_label(mould, set.k, &title, label_colour(&title))
        }
    };
    paste_label(&g, &mut face, &label);
    clip(&mut face, set.mask(mould));
    CartFace {
        rgba: face,
        w: g.w,
        h: g.h,
    }
}

/// cart.rs `bare_face`: the shell recoloured everywhere, label box included, clipped.
pub fn bare_face(set: &TemplateSet, mould: Mould, shell: &Shell) -> CartFace {
    let g = mould.at(set.k);
    let clear = shell.finish != Finish::Solid;
    let mut face = shell_face(&g, set.rgba(Asset::shell(mould, clear)), shell, true);
    clip(&mut face, set.mask(mould));
    CartFace {
        rgba: face,
        w: g.w,
        h: g.h,
    }
}

/// cart.rs `text_label`: the generated label for a stem on a given colour, `k ×` the well's size.
pub fn text_label(mould: Mould, k: u32, stem: &str, colour: [u8; 3]) -> Vec<u8> {
    generated_label(mould, k, &clean_label(stem), colour)
}

/// cart.rs `generated_label`. The layout is fitted to the device well; the glyphs are drawn at k.
fn generated_label(mould: Mould, k: u32, title: &str, bg: [u8; 3]) -> Vec<u8> {
    let (_, _, lw, lh) = mould.device().label;
    let (dw, dh) = (lw * k, lh * k);
    let mut rgba = Vec::with_capacity((dw * dh * 4) as usize);
    for _ in 0..dw * dh {
        rgba.extend_from_slice(&[bg[0], bg[1], bg[2], 255]);
    }

    if let Some(font) = text::label_font() {
        let (max_px, max_h) = match mould {
            Mould::Gba => (lh as f32 / (MAX_LINES as f32 * 1.36), f32::INFINITY),
            Mould::Notched | Mould::Rounded => {
                let room = (lh - 2 * PAD) as f32;
                (room / MAX_LINES as f32, room)
            }
        };
        let layout = text::fit_box(
            font,
            title,
            (lw - 2 * PAD) as f32,
            max_h,
            MAX_LINES,
            max_px,
            MIN_PX,
        );
        text::draw_centred(&mut rgba, dw, dh, &layout, k, ink(bg));
    }
    rgba
}

fn ink(bg: [u8; 3]) -> [u8; 3] {
    let luma = 0.2126 * bg[0] as f32 + 0.7152 * bg[1] as f32 + 0.0722 * bg[2] as f32;
    if luma > 140.0 {
        [0x1a, 0x18, 0x16]
    } else {
        [0xf4, 0xf1, 0xea]
    }
}

fn paste_label(g: &Geom, face: &mut [u8], label: &[u8]) {
    let (lx, ly, lw, lh) = g.label;
    for y in 0..lh {
        for x in 0..lw {
            let src = ((y * lw + x) * 4) as usize;
            let a = label[src + 3] as u32;
            if a == 0 {
                continue;
            }
            let d = (((y + ly) * g.w + x + lx) * 4) as usize;
            for c in 0..3 {
                face[d + c] = ((label[src + c] as u32 * a + face[d + c] as u32 * (255 - a) + 127)
                    / 255) as u8;
            }
        }
    }
}

/// The text label's colour: FNV-1a of the title as a hue.
pub fn label_colour(title: &str) -> [u8; 3] {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in title.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hsv_to_rgb((h % 360) as f32, 0.52, 0.74)
}

/// The stem without bracketed tags and lone dashes; the stem itself if nothing is left.
pub fn clean_label(stem: &str) -> String {
    let mut bare = String::with_capacity(stem.len());
    let mut depth = 0u32;
    for ch in stem.chars() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => bare.push(ch),
            _ => {}
        }
    }

    let mut out = String::with_capacity(bare.len());
    for word in bare.split_whitespace().filter(|w| *w != "-") {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    if out.is_empty() {
        stem.to_string()
    } else {
        out
    }
}

fn hsv_to_rgb(h: f32, s: f32, v: f32) -> [u8; 3] {
    let c = v * s;
    let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
    let m = v - c;
    let (r, g, b) = match (h / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    [
        ((r + m) * 255.0).round() as u8,
        ((g + m) * 255.0).round() as u8,
        ((b + m) * 255.0).round() as u8,
    ]
}
