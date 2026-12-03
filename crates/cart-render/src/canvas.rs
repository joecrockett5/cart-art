// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-gfx/src/canvas.rs (scale_px, premultiply, Sprite::{new, from_rgba, to_rgba, resized,
//   draw_over}, weights)
// Changes: only the sprite operations the cart pipeline uses.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

/// Multiply every 8-bit channel of `c` by `f / 255`, rounded.
#[inline(always)]
pub fn scale_px(c: u32, f: u32) -> u32 {
    let mut rb = (c & 0x00FF_00FF) * f + 0x0080_0080;
    rb = ((rb + ((rb >> 8) & 0x00FF_00FF)) >> 8) & 0x00FF_00FF;
    let mut ag = ((c >> 8) & 0x00FF_00FF) * f + 0x0080_0080;
    ag = (ag + ((ag >> 8) & 0x00FF_00FF)) & 0xFF00_FF00;
    rb | ag
}

/// Straight-alpha RGBA bytes to one premultiplied ARGB pixel.
#[inline(always)]
pub fn premultiply(r: u8, g: u8, b: u8, a: u8) -> u32 {
    let px = (r as u32) << 16 | (g as u32) << 8 | b as u32;
    match a {
        255 => px | 0xFF00_0000,
        0 => 0,
        _ => scale_px(px, a as u32) & 0x00FF_FFFF | (a as u32) << 24,
    }
}

/// An image to draw: premultiplied ARGB (`0xAARRGGBB`).
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Sprite {
    pub w: u32,
    pub h: u32,
    pub px: Vec<u32>,
}

impl Sprite {
    pub fn new(w: u32, h: u32) -> Sprite {
        Sprite {
            w,
            h,
            px: vec![0; (w * h) as usize],
        }
    }

    /// From straight-alpha RGBA bytes.
    pub fn from_rgba(w: u32, h: u32, rgba: &[u8]) -> Sprite {
        assert_eq!(rgba.len(), (w * h * 4) as usize, "rgba size");
        let px = rgba
            .chunks_exact(4)
            .map(|p| premultiply(p[0], p[1], p[2], p[3]))
            .collect();
        Sprite { w, h, px }
    }

    /// Back to straight-alpha RGBA bytes.
    pub fn to_rgba(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.px.len() * 4);
        for &p in &self.px {
            let a = p >> 24;
            let un = |c: u32| match a {
                0 => 0,
                _ => ((c * 255 + a / 2) / a).min(255) as u8,
            };
            out.extend_from_slice(&[un(p >> 16 & 0xFF), un(p >> 8 & 0xFF), un(p & 0xFF), a as u8]);
        }
        out
    }

    /// Area-averaged resize: a separable box filter in fixed point; enlarging falls back to nearest.
    pub fn resized(&self, w: u32, h: u32) -> Sprite {
        let (w, h) = (w.max(1), h.max(1));
        if (w, h) == (self.w, self.h) || self.w == 0 || self.h == 0 {
            let mut out = self.clone();
            if self.w == 0 || self.h == 0 {
                out = Sprite::new(w, h);
            }
            return out;
        }
        let xw = weights(self.w, w);
        let yw = weights(self.h, h);
        let mut mid = vec![[0u32; 4]; (w * self.h) as usize];
        for y in 0..self.h as usize {
            let row = &self.px[y * self.w as usize..][..self.w as usize];
            for (x, taps) in xw.iter().enumerate() {
                let mut acc = [0u32; 4];
                for &(i, k) in taps {
                    let p = row[i as usize];
                    acc[0] += (p >> 24) * k;
                    acc[1] += (p >> 16 & 0xFF) * k;
                    acc[2] += (p >> 8 & 0xFF) * k;
                    acc[3] += (p & 0xFF) * k;
                }
                mid[y * w as usize + x] = acc;
            }
        }
        let mut out = Sprite::new(w, h);
        for (y, taps) in yw.iter().enumerate() {
            for x in 0..w as usize {
                let mut acc = [0u32; 4];
                for &(i, k) in taps {
                    let m = mid[i as usize * w as usize + x];
                    for c in 0..4 {
                        acc[c] += m[c] * k;
                    }
                }
                let v = acc.map(|v| ((v + 32768) >> 16).min(255));
                let a = v[0];
                out.px[y * w as usize + x] =
                    a << 24 | v[1].min(a) << 16 | v[2].min(a) << 8 | v[3].min(a);
            }
        }
        out
    }

    /// Draw `src` over this sprite at (x, y), both premultiplied, keeping transparency.
    pub fn draw_over(&mut self, src: &Sprite, x: i32, y: i32) {
        for sy in 0..src.h as i32 {
            let dy = y + sy;
            if dy < 0 || dy >= self.h as i32 {
                continue;
            }
            for sx in 0..src.w as i32 {
                let dx = x + sx;
                if dx < 0 || dx >= self.w as i32 {
                    continue;
                }
                let s = src.px[(sy as u32 * src.w + sx as u32) as usize];
                let a = s >> 24;
                if a == 0 {
                    continue;
                }
                let d = &mut self.px[(dy as u32 * self.w + dx as u32) as usize];
                *d = match a {
                    255 => s,
                    _ => s.wrapping_add(scale_px(*d, 255 - a)),
                };
            }
        }
    }
}

/// For each output position, the source taps and their weights (summing to 256).
fn weights(src: u32, dst: u32) -> Vec<Vec<(u32, u32)>> {
    let scale = src as f64 / dst as f64;
    (0..dst)
        .map(|o| {
            if scale <= 1.0 {
                let i = (((o as f64 + 0.5) * scale) as u32).min(src - 1);
                return vec![(i, 256)];
            }
            let (a, b) = (o as f64 * scale, (o + 1) as f64 * scale);
            let mut taps = Vec::new();
            let mut i = a.floor() as u32;
            while (i as f64) < b && i < src {
                let cover = (b.min(i as f64 + 1.0) - a.max(i as f64)) / scale;
                taps.push((i, (cover * 256.0).round() as u32));
                i += 1;
            }
            let sum: u32 = taps.iter().map(|t| t.1).sum();
            if let Some(last) = taps.iter_mut().max_by_key(|t| t.1) {
                last.1 = (last.1 + 256).saturating_sub(sum);
            }
            taps
        })
        .collect()
}
