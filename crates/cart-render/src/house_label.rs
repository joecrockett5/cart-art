// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/house_label.rs (W, H, GB_W, GB_H, size, BOX_*_OF, TALL_TOP_OF, MID_ROW_OF,
//   ALPHA_EDGE, BRIGHT, stops, OLIVE_*, AMBER, pale_for, gradient, trim, placement, premultiplied, Edge, Band,
//   shown, compose, TAG_KEY, Label::{from_png, full, png})
//   crates/slot-mini-ui/src/hue.rs (hsl_to_rgb, fallback_hue, rgb_to_hsl, logo_luma)
//   crates/slot-mini/src/art/make.rs (encoded, webp_as_png, as_png, real_label, logo_label, automatic_ground)
// Changes: a platform is a `System`; the well sizes in `shown` come from geom.rs; `Label` keeps only what `png`
//   needs; `Look` is the index's ground and band without the parser (the web app parses the index);
//   `encoded` and `webp_as_png` are unchanged; tiny-skia is pinned to slot-mini's 0.11.4.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use std::borrow::Cow;

use tiny_skia::{FilterQuality, IntSize, Pixmap, PixmapPaint, Transform};

use crate::face::clean_label;
use crate::geom::Mould;
use crate::label::{cover_rgba, decode_png_bytes};
use crate::shell::System;

const TAG_KEY: &str = "slot-label";

pub const W: u32 = 1280;
pub const H: u32 = 661;

pub const GB_W: u32 = 1024;
pub const GB_H: u32 = 901;

/// The label file's size for a system (`house_label::size`).
pub fn size(system: System) -> (u32, u32) {
    match system {
        System::Gba => (W, H),
        System::Gb | System::Gbc => (GB_W, GB_H),
    }
}

const BOX_W_OF: f32 = 920.0 / W as f32;
const BOX_H_OF: f32 = 423.0 / 640.0;
const TALL_TOP_OF: f32 = 70.0 / 640.0;
const MID_ROW_OF: f32 = 320.0 / 640.0;
const ALPHA_EDGE: u8 = 16;

pub const BRIGHT: f32 = 110.0;

pub fn stops(hue: u16, logo_luma: f32) -> ([u8; 3], [u8; 3]) {
    let h = hue as f32;
    if logo_luma < BRIGHT {
        (hsl_to_rgb(h, 0.55, 0.62), hsl_to_rgb(h, 0.50, 0.84))
    } else {
        let h = if (OLIVE_LO..=OLIVE_HI).contains(&hue) {
            AMBER
        } else {
            h
        };
        (hsl_to_rgb(h, 0.65, 0.24), hsl_to_rgb(h, 0.60, 0.46))
    }
}

const OLIVE_LO: u16 = 45;
const OLIVE_HI: u16 = 75;
const AMBER: f32 = 38.0;

pub fn pale_for(deep: [u8; 3]) -> [u8; 3] {
    let (h, s, l) = rgb_to_hsl(deep);
    hsl_to_rgb(h, (s - 0.05).clamp(0.0, 1.0), (l + 0.22).clamp(0.0, 1.0))
}

pub fn gradient(lw: u32, lh: u32, deep: [u8; 3], pale: [u8; 3]) -> Vec<u8> {
    let mut px = Vec::with_capacity((lw * lh * 4) as usize);
    for y in 0..lh {
        for x in 0..lw {
            let t = 0.88 * x as f32 / lw as f32 + 0.12 * y as f32 / lh as f32;
            for c in 0..3 {
                px.push((deep[c] as f32 + (pale[c] as f32 - deep[c] as f32) * t).round() as u8);
            }
            px.push(255);
        }
    }
    px
}

pub fn trim(rgba: &[u8], w: u32, h: u32) -> Option<(u32, u32, u32, u32)> {
    let mut bounds: Option<(u32, u32, u32, u32)> = None;
    for y in 0..h {
        for x in 0..w {
            if rgba[((y * w + x) * 4 + 3) as usize] < ALPHA_EDGE {
                continue;
            }
            bounds = Some(match bounds {
                None => (x, y, x + 1, y + 1),
                Some((x0, y0, x1, y1)) => (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1)),
            });
        }
    }
    bounds
}

pub fn placement(lw: u32, lh: u32, w: u32, h: u32) -> (f32, f32, f32) {
    let by_w = BOX_W_OF * lw as f32 / w as f32;
    let by_h = BOX_H_OF * lh as f32 / h as f32;
    let scale = by_w.min(by_h);
    let x = (lw as f32 - w as f32 * scale) / 2.0;
    let y = if by_h <= by_w {
        TALL_TOP_OF * lh as f32
    } else {
        MID_ROW_OF * lh as f32 - h as f32 * scale / 2.0
    };
    (scale, x, y)
}

fn premultiplied(logo: &[u8], w: u32, (x0, y0, x1, y1): (u32, u32, u32, u32)) -> Vec<u8> {
    let mut out = Vec::with_capacity(((x1 - x0) * (y1 - y0) * 4) as usize);
    for y in y0..y1 {
        for x in x0..x1 {
            let i = ((y * w + x) * 4) as usize;
            let a = logo[i + 3] as u32;
            for c in 0..3 {
                out.push(((logo[i + c] as u32 * a + 127) / 255) as u8);
            }
            out.push(a as u8);
        }
    }
    out
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Edge {
    Top,
    Bottom,
    Left,
    Right,
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub struct Band {
    pub edge: Edge,
    pub size: f32,
    pub colour: [u8; 3],
}

impl Band {
    pub fn parse(edge: &str, size: f32, colour: &[u8]) -> Option<Band> {
        let edge = match edge {
            "top" => Edge::Top,
            "bottom" => Edge::Bottom,
            "left" => Edge::Left,
            "right" => Edge::Right,
            _ => return None,
        };
        (size > 0.0 && size < 0.5 && colour.len() >= 3).then(|| Band {
            edge,
            size,
            colour: [colour[0], colour[1], colour[2]],
        })
    }

    fn strip(&self, lw: u32, lh: u32) -> (u32, u32, u32, u32) {
        let (x0, y0, x1, y1) = shown(lw, lh);
        let (tw, th) = (self.across(x1 - x0), self.across(y1 - y0));
        match self.edge {
            Edge::Top => (0, 0, lw, y0 + th),
            Edge::Bottom => (0, y1 - th, lw, lh),
            Edge::Left => (0, 0, x0 + tw, lh),
            Edge::Right => (x1 - tw, 0, lw, lh),
        }
    }

    fn rest(&self, lw: u32, lh: u32) -> (u32, u32, u32, u32) {
        let (x0, y0, x1, y1) = shown(lw, lh);
        let (tw, th) = (self.across(x1 - x0), self.across(y1 - y0));
        match self.edge {
            Edge::Top => (x0, y0 + th, x1 - x0, y1 - y0 - th),
            Edge::Bottom => (x0, y0, x1 - x0, y1 - y0 - th),
            Edge::Left => (x0 + tw, y0, x1 - x0 - tw, y1 - y0),
            Edge::Right => (x0, y0, x1 - x0 - tw, y1 - y0),
        }
    }

    fn across(&self, n: u32) -> u32 {
        ((n as f32 * self.size).round() as u32).min(n)
    }
}

fn shown(lw: u32, lh: u32) -> (u32, u32, u32, u32) {
    let (_, _, ww, wh) = if (lw, lh) == (W, H) {
        Mould::Gba.device().label
    } else {
        Mould::Notched.device().label
    };
    let well = ww as f32 / wh as f32;
    if lw as f32 / lh as f32 > well {
        let vw = ((lh as f32 * well).round() as u32).min(lw);
        let x0 = (lw - vw) / 2;
        (x0, 0, x0 + vw, lh)
    } else {
        let vh = ((lw as f32 / well).round() as u32).min(lh);
        let y0 = (lh - vh) / 2;
        (0, y0, lw, y0 + vh)
    }
}

#[allow(clippy::too_many_arguments)]
pub fn compose(
    logo: &[u8],
    w: u32,
    h: u32,
    lw: u32,
    lh: u32,
    deep: [u8; 3],
    pale: [u8; 3],
    band: Option<Band>,
) -> Vec<u8> {
    let mut ground = gradient(lw, lh, deep, pale);
    if let Some(b) = band {
        let (x0, y0, x1, y1) = b.strip(lw, lh);
        for y in y0..y1 {
            for x in x0..x1 {
                let i = ((y * lw + x) * 4) as usize;
                ground[i..i + 3].copy_from_slice(&b.colour);
            }
        }
    }
    let Some(bounds) = trim(logo, w, h) else {
        return ground;
    };
    let (tw, th) = (bounds.2 - bounds.0, bounds.3 - bounds.1);
    let Some(src) = IntSize::from_wh(tw, th)
        .and_then(|size| Pixmap::from_vec(premultiplied(logo, w, bounds), size))
    else {
        return ground;
    };
    let size = IntSize::from_wh(lw, lh).expect("the label's size is not zero");
    let mut dst = Pixmap::from_vec(ground, size).expect("the gradient is the label's size");
    let (ax, ay, aw, ah) = band.map_or((0, 0, lw, lh), |b| b.rest(lw, lh));
    let (scale, x, y) = placement(aw, ah, tw, th);
    let paint = PixmapPaint {
        quality: FilterQuality::Bicubic,
        ..PixmapPaint::default()
    };
    dst.draw_pixmap(
        0,
        0,
        src.as_ref(),
        &paint,
        Transform::from_row(scale, 0.0, 0.0, scale, x + ax as f32, y + ay as f32),
        None,
    );
    dst.take()
}

/// A label image as slot-mini writes it to `Labels/<SYS>/<stem>.png`.
pub struct Label {
    /// `Some(deep)` for a logo label: the ground is recorded in a `tEXt` tag.
    logo: Option<[u8; 3]>,
    lw: u32,
    lh: u32,
    rgba: Vec<u8>,
}

impl Label {
    pub fn from_png(
        png: &[u8],
        deep: [u8; 3],
        system: System,
        band: Option<Band>,
    ) -> Option<Label> {
        let (logo, w, h) = decode_png_bytes(png)?;
        let (lw, lh) = size(system);
        let rgba = compose(&logo, w, h, lw, lh, deep, pale_for(deep), band);
        Some(Label {
            logo: Some(deep),
            lw,
            lh,
            rgba,
        })
    }

    pub fn full(png: &[u8], system: System) -> Option<Label> {
        let (art, w, h) = decode_png_bytes(png)?;
        let (lw, lh) = size(system);
        let mut rgba = cover_rgba(&art, w, h, lw, lh)?;
        for p in rgba.chunks_exact_mut(4) {
            let a = p[3] as u32;
            for c in &mut p[..3] {
                *c = ((*c as u32 * a + 127) / 255) as u8;
            }
            p[3] = 255;
        }
        Some(Label {
            logo: None,
            lw,
            lh,
            rgba,
        })
    }

    pub fn rgba(&self) -> &[u8] {
        &self.rgba
    }

    pub fn size(&self) -> (u32, u32) {
        (self.lw, self.lh)
    }

    pub fn png(&self) -> Vec<u8> {
        let rgb: Vec<u8> = self
            .rgba
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, self.lw, self.lh);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            if let Some([r, g, b]) = self.logo {
                enc.add_text_chunk(TAG_KEY.to_string(), format!("logo {r:02x}{g:02x}{b:02x}"))
                    .expect("the tag is valid Latin-1");
            }
            enc.write_header()
                .expect("a PNG header writes into a Vec")
                .write_image_data(&rgb)
                .expect("PNG data writes into a Vec");
        }
        out
    }
}

// hue.rs

pub fn hsl_to_rgb(h: f32, s: f32, l: f32) -> [u8; 3] {
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let sector = h.rem_euclid(360.0) / 60.0;
    let x = c * (1.0 - (sector % 2.0 - 1.0).abs());
    let (r, g, b) = match sector as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c / 2.0;
    [r, g, b].map(|v| ((v + m) * 255.0).round().clamp(0.0, 255.0) as u8)
}

pub fn fallback_hue(stem: &str) -> u16 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in clean_label(stem).as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    (h % 360) as u16
}

pub fn rgb_to_hsl(rgb: [u8; 3]) -> (f32, f32, f32) {
    let (r, g, b) = (
        rgb[0] as f32 / 255.0,
        rgb[1] as f32 / 255.0,
        rgb[2] as f32 / 255.0,
    );
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    let l = (max + min) / 2.0;
    if d == 0.0 {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let h = if max == r {
        60.0 * ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    (h, s.clamp(0.0, 1.0), l)
}

pub fn logo_luma(png: &[u8]) -> f32 {
    let Some((px, w, h)) = decode_png_bytes(png) else {
        return 255.0;
    };
    let (mut sum, mut n) = (0.0, 0usize);
    for i in 0..(w * h) as usize {
        if px[i * 4 + 3] < 200 {
            continue;
        }
        sum += 0.2126 * px[i * 4] as f32
            + 0.7152 * px[i * 4 + 1] as f32
            + 0.0722 * px[i * 4 + 2] as f32;
        n += 1;
    }
    if n == 0 {
        255.0
    } else {
        sum / n as f32
    }
}

// make.rs

/// The index entry's `look` (art/index.rs `Look`): the ground colour and an optional band.
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct Look {
    pub ground: [u8; 3],
    pub band: Option<Band>,
}

fn encoded(width: u32, height: u32, color: png::ColorType, pixels: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(color);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().ok()?.write_image_data(pixels).ok()?;
    }
    Some(out)
}

fn webp_as_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(bytes)).ok()?;
    let (width, height) = decoder.dimensions();
    let color = match decoder.has_alpha() {
        true => png::ColorType::Rgba,
        false => png::ColorType::Rgb,
    };
    let mut pixels = vec![0; decoder.output_buffer_size()?];
    decoder.read_image(&mut pixels).ok()?;
    encoded(width, height, color, &pixels)
}

/// WebP and JPEG to PNG; anything else is passed through as PNG bytes (make.rs `as_png`).
pub fn as_png(bytes: &[u8]) -> Option<Cow<'_, [u8]>> {
    if bytes.starts_with(b"RIFF") {
        return webp_as_png(bytes).map(Cow::Owned);
    }
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return Some(Cow::Borrowed(bytes));
    }
    let mut decoder = jpeg_decoder::Decoder::new(bytes);
    let pixels = decoder.decode().ok()?;
    let info = decoder.info()?;
    let color = match info.pixel_format {
        jpeg_decoder::PixelFormat::RGB24 => png::ColorType::Rgb,
        jpeg_decoder::PixelFormat::L8 => png::ColorType::Grayscale,
        _ => return None,
    };
    encoded(
        u32::from(info.width),
        u32::from(info.height),
        color,
        &pixels,
    )
    .map(Cow::Owned)
}

/// A real label: the scan covered to the label size and flattened onto black.
pub fn real_label(scan: &[u8], system: System) -> Option<Vec<u8>> {
    Label::full(&as_png(scan)?, system).map(|l| l.png())
}

/// A logo label: the wheel logo on the index's ground, or a ground from the stem's hue.
pub fn logo_label(
    wheel: &[u8],
    look: Option<&Look>,
    stem: &str,
    system: System,
) -> Option<Vec<u8>> {
    let wheel = as_png(wheel)?;
    let wheel = &wheel[..];
    let deep = automatic_ground(wheel, look, stem);
    Label::from_png(wheel, deep, system, look.and_then(|l| l.band)).map(|l| l.png())
}

pub fn automatic_ground(wheel: &[u8], look: Option<&Look>, stem: &str) -> [u8; 3] {
    match look {
        Some(look) => look.ground,
        None => stops(fallback_hue(stem), logo_luma(wheel)).0,
    }
}
