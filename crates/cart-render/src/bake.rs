//! Label sources in the browser: decode PNG, JPEG or WebP, bake a crop to the export size, probe a PNG the way
//! the device reads it, and make a preview. New code (ARCHITECTURE §5, DECISIONS D6); the resampling and the
//! flatten onto black are slot-mini's (`label::cover_region`, `house_label::Label::full`).

use crate::canvas::Sprite;
use crate::compose::fitted;
use crate::geom::Mould;
use crate::label::{cover_region, decode_png_bytes, exif_orientation, orient, png_error};
use crate::shell::System;

/// Decoded pixels may not exceed this many bytes of RGBA (about 67 megapixels).
const MAX_RGBA: usize = 256 << 20;

/// A crop of a label source into the well's aspect (`Crop` in web/src/types.ts): `zoom` 1 is cover, the centre
/// is normalised (0–1) in the source.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Crop {
    pub zoom: f64,
    pub cx: f64,
    pub cy: f64,
}

impl Default for Crop {
    fn default() -> Crop {
        Crop {
            zoom: 1.0,
            cx: 0.5,
            cy: 0.5,
        }
    }
}

/// The baked label's size: the well's exact aspect at the label file's width, so the device's cover-fit is a
/// no-op (DECISIONS D6, `LABEL_EXPORT_SIZE`): 1280 × 659 (GBA), 1024 × 914 (GB/GBC).
pub fn export_size(system: System) -> (u32, u32) {
    let (w, mould) = match system {
        System::Gba => (crate::house_label::W, Mould::Gba),
        System::Gb | System::Gbc => (crate::house_label::GB_W, Mould::Notched),
    };
    let (_, _, ww, wh) = mould.device().label;
    (w, (w * wh + ww / 2) / ww)
}

fn rgb_to_rgba(rgb: &[u8]) -> Vec<u8> {
    rgb.chunks_exact(3)
        .flat_map(|p| [p[0], p[1], p[2], 255])
        .collect()
}

fn grey_to_rgba(l: &[u8]) -> Vec<u8> {
    l.iter().flat_map(|&v| [v, v, v, 255]).collect()
}

fn checked_size(w: u32, h: u32) -> Result<(), String> {
    match (w as usize)
        .checked_mul(h as usize)
        .and_then(|n| n.checked_mul(4))
    {
        _ if w == 0 || h == 0 => Err("the image is empty".into()),
        Some(n) if n <= MAX_RGBA => Ok(()),
        _ => Err(format!("the image is too large ({w} × {h})")),
    }
}

/// The orientation in an EXIF block as WebP stores it (sometimes with JPEG's `Exif\0\0` prefix).
fn orientation_of(exif: &[u8]) -> u16 {
    let tiff = exif.strip_prefix(b"Exif\0\0").unwrap_or(exif);
    exif_orientation(tiff).unwrap_or(1)
}

fn decode_webp(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    let err = |e: image_webp::DecodingError| format!("not a readable WebP: {e}");
    let mut dec = image_webp::WebPDecoder::new(std::io::Cursor::new(bytes)).map_err(err)?;
    let (w, h) = dec.dimensions();
    checked_size(w, h)?;
    let orientation = dec
        .exif_metadata()
        .ok()
        .flatten()
        .map_or(1, |e| orientation_of(&e));
    let size = dec.output_buffer_size().ok_or("the image is too large")?;
    let mut px = vec![0; size];
    dec.read_image(&mut px).map_err(err)?;
    let rgba = if dec.has_alpha() {
        px
    } else {
        rgb_to_rgba(&px)
    };
    Ok(orient(rgba, w, h, orientation))
}

fn decode_jpeg(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    let mut dec = jpeg_decoder::Decoder::new(bytes);
    dec.set_max_decoding_buffer_size(MAX_RGBA);
    let px = dec
        .decode()
        .map_err(|e| format!("not a readable JPEG: {e}"))?;
    let info = dec.info().ok_or("not a readable JPEG")?;
    let (w, h) = (u32::from(info.width), u32::from(info.height));
    checked_size(w, h)?;
    let rgba = match info.pixel_format {
        jpeg_decoder::PixelFormat::RGB24 => rgb_to_rgba(&px),
        jpeg_decoder::PixelFormat::L8 => grey_to_rgba(&px),
        other => return Err(format!("unsupported JPEG pixel format {other:?}")),
    };
    let orientation = dec.exif_data().map_or(1, orientation_of);
    Ok(orient(rgba, w, h, orientation))
}

/// Decode a PNG, JPEG or WebP to straight RGBA, turned upright by its EXIF orientation.
pub fn decode_image(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    if bytes.starts_with(b"RIFF") {
        return decode_webp(bytes);
    }
    if bytes.starts_with(&[0xFF, 0xD8]) {
        return decode_jpeg(bytes);
    }
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("not a PNG, JPEG or WebP image".into());
    }
    let (rgba, w, h) = decode_png_bytes(bytes).ok_or_else(|| {
        png_error(bytes).map_or("not a PNG, JPEG or WebP image".into(), |e| {
            format!("not a readable PNG: {e}")
        })
    })?;
    checked_size(w, h)?;
    Ok((rgba, w, h))
}

/// Bake a label source with a crop into an opaque RGB PNG at `export_size(system)`: the crop frame is
/// area-averaged to the export size (`cover_region`), then flattened onto black as `Label::full` does. The PNG
/// carries no ancillary chunks. With the default crop the frame is exactly `cover_rgba`'s.
pub fn bake_label(source: &[u8], system: System, crop: Crop) -> Result<Vec<u8>, String> {
    let (src, sw, sh) = decode_image(source)?;
    let (w, h) = export_size(system);
    let zoom = if crop.zoom.is_finite() {
        crop.zoom.clamp(1.0, 64.0)
    } else {
        1.0
    };
    let centre = |c: f64| {
        if c.is_finite() {
            c.clamp(0.0, 1.0)
        } else {
            0.5
        }
    };
    let (cx, cy) = (centre(crop.cx), centre(crop.cy));
    // cover_rgba's frame, zoomed, then moved from the middle to the chosen centre and kept inside the source.
    let scale = (w as f32 / sw as f32).max(h as f32 / sh as f32) * zoom as f32;
    let (fw, fh) = (w as f32 / scale, h as f32 / scale);
    let ox = (sw as f32 - fw) / 2.0 + (cx as f32 - 0.5) * sw as f32;
    let oy = (sh as f32 - fh) / 2.0 + (cy as f32 - 0.5) * sh as f32;
    let ox = ox.min(sw as f32 - fw).max(0.0);
    let oy = oy.min(sh as f32 - fh).max(0.0);
    let mut rgba = cover_region(&src, sw, sh, w, h, scale, ox, oy);
    let rgb: Vec<u8> = rgba
        .chunks_exact_mut(4)
        .flat_map(|p| {
            let a = p[3] as u32;
            [0, 1, 2].map(|c| ((p[c] as u32 * a + 127) / 255) as u8)
        })
        .collect();
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header()
            .map_err(|e| e.to_string())?
            .write_image_data(&rgb)
            .map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// What the device would make of a label file (`LabelProbe`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Probe {
    pub ok: bool,
    /// The size the device sees (after its EXIF turn); 0 when it would not decode.
    pub width: u32,
    pub height: u32,
    pub reason: Option<String>,
}

/// Decode a PNG the way the device does (`decode_png_bytes`) to say whether it would be accepted as a label.
pub fn probe_label(png: &[u8]) -> Probe {
    if let Some((_, width, height)) = decode_png_bytes(png) {
        return Probe {
            ok: true,
            width,
            height,
            reason: None,
        };
    }
    let reason = if png.starts_with(&[0xFF, 0xD8]) {
        "a JPEG, not a PNG".to_string()
    } else if png.starts_with(b"RIFF") {
        "a WebP, not a PNG".to_string()
    } else {
        png_error(png).unwrap_or_else(|| "not a PNG the device can read".to_string())
    };
    Probe {
        ok: false,
        width: 0,
        height: 0,
        reason: Some(reason),
    }
}

/// Decode any supported image to straight RGBA at most `max_side` on its longer side (premultiplied box
/// downscale; never enlarged).
pub fn decode_preview(source: &[u8], max_side: u32) -> Result<(Vec<u8>, u32, u32), String> {
    let (rgba, w, h) = decode_image(source)?;
    let max_side = max_side.max(1);
    if w.max(h) <= max_side {
        return Ok((rgba, w, h));
    }
    let (pw, ph) = fitted(w, h, max_side);
    let small = Sprite::from_rgba(w, h, &rgba).resized(pw, ph);
    Ok((small.to_rgba(), pw, ph))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_export_sizes_are_d6s() {
        assert_eq!(export_size(System::Gba), (1280, 659));
        assert_eq!(export_size(System::Gb), (1024, 914));
        assert_eq!(export_size(System::Gbc), (1024, 914));
    }

    #[test]
    fn webp_exif_may_carry_the_jpeg_prefix() {
        let tiff = b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0";
        assert_eq!(orientation_of(tiff), 6);
        let mut prefixed = b"Exif\0\0".to_vec();
        prefixed.extend_from_slice(tiff);
        assert_eq!(orientation_of(&prefixed), 6);
        assert_eq!(orientation_of(b"junk"), 1);
    }

    #[test]
    fn garbage_is_refused_with_a_reason() {
        assert_eq!(
            decode_image(b"hello").unwrap_err(),
            "not a PNG, JPEG or WebP image"
        );
        assert!(decode_image(b"\x89PNG\r\n\x1a\n\0\0")
            .unwrap_err()
            .starts_with("not a readable PNG"));
        assert!(decode_image(&[0xFF, 0xD8, 0, 0]).is_err());
        assert!(decode_image(b"RIFF\0\0\0\0WEBP").is_err());
        let p = probe_label(&[0xFF, 0xD8, 0xFF]);
        assert!(!p.ok);
        assert_eq!(p.reason.as_deref(), Some("a JPEG, not a PNG"));
    }
}
