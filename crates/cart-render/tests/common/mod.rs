//! Test helpers: synthetic ROMs and labels, the fixture table shared by the gates.
//! Never commit real ROMs or label art (.claude/rules/testing.md): everything here is generated.
#![allow(dead_code)]

pub mod fixtures;
pub mod metrics;

use cart_render::shell::{Outline, ShellChoice, ShellFinish, System};

/// A GBA ROM with a valid header: title at 0xA0, code at 0xAC, 0x96 at 0xB2, complement check at 0xBD.
pub fn gba_rom(title: &str, code: &[u8]) -> Vec<u8> {
    let mut rom = vec![0u8; 0x200];
    rom[..4].copy_from_slice(&[0x2e, 0x00, 0x00, 0xea]);
    for (i, b) in title.bytes().take(12).enumerate() {
        rom[0xa0 + i] = b;
    }
    rom[0xac..0xac + code.len().min(4)].copy_from_slice(&code[..code.len().min(4)]);
    rom[0xb0..0xb2].copy_from_slice(b"01");
    rom[0xb2] = 0x96;
    let mut chk = 0u8;
    for b in &rom[0xa0..=0xbc] {
        chk = chk.wrapping_sub(*b);
    }
    rom[0xbd] = chk.wrapping_sub(0x19);
    for (i, b) in rom.iter_mut().enumerate().skip(0xc0) {
        *b = (i as u8).wrapping_mul(37);
    }
    rom
}

/// A GB/GBC ROM with a valid header: title at 0x134, code at 0x13F, CGB flag at 0x143, destination at
/// 0x14A (0 = Japan), header checksum at 0x14D.
pub fn gb_rom(title: &str, code: &[u8], cgb: u8, dest: u8) -> Vec<u8> {
    let mut rom = vec![0u8; 0x200];
    rom[0x100..0x104].copy_from_slice(&[0x00, 0xc3, 0x50, 0x01]);
    for (i, b) in title.bytes().take(11).enumerate() {
        rom[0x134 + i] = b;
    }
    rom[0x13f..0x13f + code.len()].copy_from_slice(code);
    rom[0x143] = cgb;
    rom[0x14a] = dest;
    let mut x = 0u8;
    for b in &rom[0x134..=0x14c] {
        x = x.wrapping_sub(*b).wrapping_sub(1);
    }
    rom[0x14d] = x;
    rom
}

/// The bytes `RomInfo.header` would hold: the first min(size, 0x150).
pub fn header_of(rom: &[u8]) -> &[u8] {
    &rom[..rom.len().min(0x150)]
}

pub fn choice(outline: Outline, colour: u32, finish: ShellFinish) -> Option<ShellChoice> {
    Some(ShellChoice {
        outline,
        colour: [(colour >> 16) as u8, (colour >> 8) as u8, colour as u8],
        finish,
    })
}

/// How a synthetic label's alpha is made.
#[derive(Copy, Clone, Debug)]
pub enum Alpha {
    Opaque,
    /// A soft disc: opaque in the middle, fading out, transparent in the corners.
    Disc,
}

/// A synthetic label: gradients, a checker and a ring, straight RGBA.
pub fn synth_rgba(w: u32, h: u32, alpha: Alpha) -> Vec<u8> {
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let r = (x * 255 / w.max(2).saturating_sub(1).max(1)).min(255) as u8;
            let g = (y * 255 / h.max(2).saturating_sub(1).max(1)).min(255) as u8;
            let b = if ((x / 16) ^ (y / 16)) & 1 == 0 {
                40
            } else {
                210
            };
            let (dx, dy) = (x as f64 - w as f64 / 2.0, y as f64 - h as f64 / 2.0);
            let d = (dx * dx / (w as f64 * w as f64) + dy * dy / (h as f64 * h as f64)).sqrt();
            let ring = (0.30..0.34).contains(&d);
            let (r, g, b) = if ring { (255, 255, 255) } else { (r, g, b) };
            let a = match alpha {
                Alpha::Opaque => 255,
                Alpha::Disc => ((0.5 - d) * 4.0 * 255.0).clamp(0.0, 255.0) as u8,
            };
            out.extend_from_slice(&[r, g, b, a]);
        }
    }
    out
}

/// Encode straight RGBA as an RGBA PNG, optionally with an `eXIf` orientation chunk.
pub fn png_rgba(w: u32, h: u32, rgba: &[u8], orientation: Option<u16>) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().unwrap();
        if let Some(o) = orientation {
            // A big-endian TIFF block with one IFD entry: 0x0112 SHORT 1 = o.
            let mut exif = b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01".to_vec();
            exif.extend_from_slice(&o.to_be_bytes());
            exif.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
            writer
                .write_chunk(png::chunk::ChunkType(*b"eXIf"), &exif)
                .unwrap();
        }
        writer.write_image_data(rgba).unwrap();
    }
    out
}

/// A grey + alpha PNG.
pub fn png_grey_alpha(w: u32, h: u32) -> Vec<u8> {
    let rgba = synth_rgba(w, h, Alpha::Disc);
    let ga: Vec<u8> = rgba
        .chunks_exact(4)
        .flat_map(|p| [p[0] / 2 + p[1] / 2, p[3]])
        .collect();
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, w, h);
    enc.set_color(png::ColorType::GrayscaleAlpha);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().unwrap().write_image_data(&ga).unwrap();
    out
}

/// An indexed PNG with a tRNS chunk (16 colours, some transparent).
pub fn png_indexed(w: u32, h: u32) -> Vec<u8> {
    let mut palette = Vec::new();
    let mut trns = Vec::new();
    for i in 0..16u8 {
        palette.extend_from_slice(&[i * 16, 255 - i * 16, (u32::from(i) * 53 % 255) as u8]);
        trns.push(if i % 4 == 0 { 0 } else { 64 + i * 12 });
    }
    let idx: Vec<u8> = (0..w * h)
        .map(|i| (((i % w) / 20 + (i / w) / 20) % 16) as u8)
        .collect();
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, w, h);
    enc.set_color(png::ColorType::Indexed);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_palette(palette);
    enc.set_trns(trns);
    enc.write_header().unwrap().write_image_data(&idx).unwrap();
    out
}

pub fn synth_png(w: u32, h: u32, alpha: Alpha) -> Vec<u8> {
    png_rgba(w, h, &synth_rgba(w, h, alpha), None)
}

pub fn system_name(s: System) -> &'static str {
    match s {
        System::Gba => "GBA",
        System::Gb => "GB",
        System::Gbc => "GBC",
    }
}

/// Write an RGBA image to a PNG file (for diff images and goldens).
pub fn write_png(path: &std::path::Path, w: u32, h: u32, rgba: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, png_rgba(w, h, rgba, None)).unwrap();
}
