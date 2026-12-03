//! Cart templates at scale k (docs/ARCHITECTURE.md §6.1, DECISIONS D5).
//!
//! - The three silhouette masks are slot's SVG masters rasterised at k × the device size with resvg (02 §4.2).
//! - The painted layers (shells, interiors, boards) have no master above device size, so they are slot-mini's
//!   device PNGs resampled to k with a pinned Lanczos-3 (`lanczos`). The cart pipeline clips them to the mask
//!   exactly as the device does, so the outline is crisp vector output.
//!
//! Native only: this reads files. `cart-render`'s build script runs it and embeds the output.

use std::path::{Path, PathBuf};

pub mod lanczos;
pub mod svg;

/// The scale `cart-render` embeds.
pub const HIRES_K: u32 = 3;

/// The 13 templates in `cart-render`'s `templates::ASSETS` order, with their device sizes. `alias` names the
/// template an entry is byte-identical to in slot-mini's assets (the clear shells, 02 §0); it is written once.
pub const TEMPLATES: [(&str, u32, u32, Option<&str>); 13] = [
    ("gba_cart", 360, 212, None),
    ("gb_cart", 312, 337, None),
    ("gbc_cart", 312, 337, None),
    ("gba_neutral", 360, 212, None),
    ("gb_neutral", 312, 337, None),
    ("gbc_neutral", 312, 337, None),
    ("gba_clear", 360, 212, Some("gba_neutral")),
    ("gbc_clear", 312, 337, Some("gbc_neutral")),
    ("gba_interior", 360, 212, None),
    ("gb_interior", 312, 337, None),
    ("gbc_interior", 312, 337, None),
    ("board", 360, 212, None),
    ("gb_board", 312, 337, None),
];

/// One template image, straight RGBA.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Template {
    pub name: &'static str,
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

/// Where the sources live in this repository's submodules.
#[derive(Clone, Debug)]
pub struct Sources {
    /// `reference/slot/crates/slot-ui/assets` (the SVG masters).
    pub svgs: PathBuf,
    /// `reference/slot-mini/assets` (the device PNGs).
    pub device: PathBuf,
}

impl Sources {
    /// The submodules under a checkout's root.
    pub fn in_repo(root: &Path) -> Sources {
        Sources {
            svgs: root.join("reference/slot/crates/slot-ui/assets"),
            device: root.join("reference/slot-mini/assets"),
        }
    }

    /// Every file the templates are made from, for `cargo:rerun-if-changed`.
    pub fn inputs(&self) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = svg::MASK_SVGS
            .iter()
            .map(|m| self.svgs.join(m.file))
            .collect();
        for (name, _, _, alias) in TEMPLATES {
            if alias.is_none() && !name.ends_with("_cart") {
                out.push(self.device.join(format!("{name}.png")));
            }
        }
        out
    }
}

/// An error making the templates, with the file it concerns.
#[derive(Debug)]
pub struct Error(pub String);

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

/// Read the three SVG masters and check each against its pinned sha256.
pub fn read_svgs(dir: &Path) -> Result<[String; 3], Error> {
    let read = |m: &svg::MaskSvg| -> Result<String, Error> {
        let path = dir.join(m.file);
        let text = std::fs::read_to_string(&path)
            .map_err(|e| Error(format!("{}: {e}", path.display())))?;
        let got = svg::sha256_hex(text.as_bytes());
        if got != m.sha256 {
            return Err(Error(format!(
                "{}: sha256 {got}, pinned {} (slot's cart geometry changed?)",
                path.display(),
                m.sha256
            )));
        }
        Ok(text)
    };
    Ok([
        read(&svg::MASK_SVGS[0])?,
        read(&svg::MASK_SVGS[1])?,
        read(&svg::MASK_SVGS[2])?,
    ])
}

/// Decode a device PNG to straight RGBA8, as slot-mini's `decode_png_bytes` does for RGBA files.
pub fn decode_device(path: &Path, w: u32, h: u32) -> Result<Vec<u8>, Error> {
    let err = |e: &dyn std::fmt::Display| Error(format!("{}: {e}", path.display()));
    let file = std::fs::File::open(path).map_err(|e| err(&e))?;
    let mut dec = png::Decoder::new(std::io::BufReader::new(file));
    dec.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = dec.read_info().map_err(|e| err(&e))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).map_err(|e| err(&e))?;
    if (info.width, info.height) != (w, h) || info.color_type != png::ColorType::Rgba {
        return Err(err(&format!(
            "expected {w}x{h} RGBA, found {}x{} {:?}",
            info.width, info.height, info.color_type
        )));
    }
    buf.truncate(info.buffer_size());
    Ok(buf)
}

/// Resample a device layer to scale k (1 = as is).
pub fn resample(rgba: &[u8], w: u32, h: u32, k: u32) -> Vec<u8> {
    match k {
        1 => rgba.to_vec(),
        3 => lanczos::upscale3(rgba, w, h),
        _ => panic!("only k = 1 and k = 3 have Lanczos tables"),
    }
}

/// The full template set at scale k, in `TEMPLATES` order. An alias entry is `None`.
pub fn template_set(src: &Sources, k: u32) -> Result<Vec<Option<Template>>, Error> {
    let svgs = read_svgs(&src.svgs)?;
    let ([gba, gb, gbc], _) = svg::render_masks([&svgs[0], &svgs[1], &svgs[2]], k);
    let mut masks = [Some(gba), Some(gb), Some(gbc)];
    let mut out = Vec::with_capacity(TEMPLATES.len());
    for (i, (name, w, h, alias)) in TEMPLATES.into_iter().enumerate() {
        if alias.is_some() {
            out.push(None);
            continue;
        }
        let rgba = match masks.get_mut(i) {
            Some(mask) => mask.take().expect("each mask once"),
            None => {
                let device = decode_device(&src.device.join(format!("{name}.png")), w, h)?;
                resample(&device, w, h, k)
            }
        };
        out.push(Some(Template {
            name,
            w: w * k,
            h: h * k,
            rgba,
        }));
    }
    Ok(out)
}

pub use svg::encode_png;
