//! Labels: house_label.rs against slot-mini itself (art/make.rs `as_png`, `real_label`, `logo_label`; house_label
//! and hue helpers), byte for byte; then the new label tools (`bake_label`, `probe_label`, `decode_preview`,
//! `default_choice`). Every image is synthetic.

mod common;

use cart_render::bake::{self, Crop};
use cart_render::house_label::{self, Band, Edge, Look};
use cart_render::label;
use cart_render::shell::{self, Outline, ShellFinish, System};

use slot_mini::art::index::Look as SlotLook;
use slot_mini::art::make as slot_make;
use slot_mini_store::Platform;
use slot_mini_ui::house_label as slot_house;

const SYSTEMS: [System; 3] = [System::Gba, System::Gb, System::Gbc];

fn platform(s: System) -> Platform {
    match s {
        System::Gba => Platform::Gba,
        System::Gb => Platform::Gb,
        System::Gbc => Platform::Gbc,
    }
}

/// An opaque "scan": smooth gradients with a few hard edges.
fn scan_rgba(w: u32, h: u32) -> Vec<u8> {
    (0..w * h)
        .flat_map(|i| {
            let (x, y) = (i % w, i / w);
            let edge = if (x / 16 + y / 16) % 5 == 0 { 60 } else { 0 };
            [
                (x * 255 / w) as u8,
                (y * 255 / h) as u8,
                (((x + y) * 3) % 256) as u8 / 2 + edge,
                255,
            ]
        })
        .collect()
}

/// A "wheel logo": a bright or dark lozenge on transparency, with a soft edge and a transparent margin.
fn logo_rgba(w: u32, h: u32, bright: bool) -> Vec<u8> {
    (0..w * h)
        .flat_map(|i| {
            let (x, y) = (i % w, i / w);
            let (dx, dy) = (
                (x as f32 - w as f32 / 2.0) / (w as f32 * 0.4),
                (y as f32 - h as f32 / 2.0) / (h as f32 * 0.3),
            );
            let d = dx.abs() + dy.abs();
            let a = ((1.0 - d) * 6.0).clamp(0.0, 1.0);
            let (r, g, b) = if bright {
                (240, 230, (x % 200) as u8 + 40)
            } else {
                (30, (y % 90) as u8, 60)
            };
            [r, g, b, (a * 255.0).round() as u8]
        })
        .collect()
}

fn webp(rgba: &[u8], w: u32, h: u32, alpha: bool, exif: Option<Vec<u8>>) -> Vec<u8> {
    let mut out = Vec::new();
    let mut enc = image_webp::WebPEncoder::new(&mut out);
    if let Some(e) = exif {
        enc.set_exif_metadata(e);
    }
    if alpha {
        enc.encode(rgba, w, h, image_webp::ColorType::Rgba8)
            .unwrap();
    } else {
        let rgb: Vec<u8> = rgba
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        enc.encode(&rgb, w, h, image_webp::ColorType::Rgb8).unwrap();
    }
    out
}

fn jpeg(rgba: &[u8], w: u32, h: u32, grey: bool, exif: Option<&[u8]>) -> Vec<u8> {
    let mut out = Vec::new();
    let mut enc = jpeg_encoder::Encoder::new(&mut out, 92);
    if let Some(e) = exif {
        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend_from_slice(e);
        enc.add_app_segment(1, &app1).unwrap();
    }
    if grey {
        let l: Vec<u8> = rgba.chunks_exact(4).map(|p| p[1]).collect();
        enc.encode(&l, w as u16, h as u16, jpeg_encoder::ColorType::Luma)
            .unwrap();
    } else {
        enc.encode(rgba, w as u16, h as u16, jpeg_encoder::ColorType::Rgba)
            .unwrap();
    }
    out
}

/// A big-endian TIFF block with one orientation entry.
fn tiff_orientation(o: u16) -> Vec<u8> {
    let mut t = b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01".to_vec();
    t.extend_from_slice(&o.to_be_bytes());
    t.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    t
}

/// (name, encoded bytes) of every source kind the art host and uploads can produce.
fn sources() -> Vec<(&'static str, Vec<u8>)> {
    let (w, h) = (300, 180);
    let scan = scan_rgba(w, h);
    let logo = logo_rgba(260, 120, true);
    let dark = logo_rgba(200, 200, false);
    vec![
        ("png_scan", common::png_rgba(w, h, &scan, None)),
        ("png_scan_exif6", common::png_rgba(w, h, &scan, Some(6))),
        ("png_logo", common::png_rgba(260, 120, &logo, None)),
        ("png_dark_logo", common::png_rgba(200, 200, &dark, None)),
        ("png_grey_alpha", common::png_grey_alpha(90, 70)),
        ("png_indexed", common::png_indexed(64, 40)),
        ("webp_scan", webp(&scan, w, h, false, None)),
        ("webp_logo", webp(&logo, 260, 120, true, None)),
        ("webp_dark_logo", webp(&dark, 200, 200, true, None)),
        ("jpeg_scan", jpeg(&scan, w, h, false, None)),
        ("jpeg_grey", jpeg(&scan, w, h, true, None)),
        ("tiny", common::png_rgba(1, 1, &[200, 10, 10, 255], None)),
        ("garbage", b"not an image at all".to_vec()),
    ]
}

#[test]
fn as_png_matches_slot_mini() {
    for (name, bytes) in sources() {
        let ours = house_label::as_png(&bytes).map(|c| c.into_owned());
        let theirs = slot_make::as_png(&bytes).map(|c| c.into_owned());
        assert_eq!(ours, theirs, "{name}");
    }
}

#[test]
fn real_labels_match_slot_mini() {
    let mut n = 0;
    for (name, bytes) in sources() {
        for s in SYSTEMS {
            let ours = house_label::real_label(&bytes, s);
            let theirs = slot_make::real_label(&bytes, platform(s));
            assert_eq!(ours.is_some(), theirs.is_some(), "{name} {s:?}");
            assert!(ours == theirs, "{name} {s:?}: real label differs");
            if let Some(png) = ours {
                let (_, w, h) = label::decode_png_bytes(&png).unwrap();
                assert_eq!((w, h), house_label::size(s));
                n += 1;
            }
        }
    }
    assert!(n >= 30, "{n} real labels compared");
}

#[test]
fn logo_labels_match_slot_mini() {
    let edges = [
        ("top", Edge::Top, slot_house::Edge::Top),
        ("bottom", Edge::Bottom, slot_house::Edge::Bottom),
        ("left", Edge::Left, slot_house::Edge::Left),
        ("right", Edge::Right, slot_house::Edge::Right),
    ];
    let mut looks: Vec<(Option<Look>, Option<SlotLook>)> = vec![
        (None, None),
        (
            Some(Look {
                ground: [0x20, 0x40, 0x90],
                band: None,
            }),
            Some(SlotLook {
                ground: [0x20, 0x40, 0x90],
                band: None,
            }),
        ),
    ];
    for (word, ours, theirs) in edges {
        let size = 0.18;
        let colour = [0xf0, 0xc0, 0x10];
        let band = Band::parse(word, size, &colour).unwrap();
        assert_eq!(band.edge, ours);
        let slot_band = slot_house::Band::parse(word, size, &colour).unwrap();
        assert_eq!(slot_band.edge, theirs);
        looks.push((
            Some(Look {
                ground: [0x70, 0x10, 0x30],
                band: Some(band),
            }),
            Some(SlotLook {
                ground: [0x70, 0x10, 0x30],
                band: Some(slot_band),
            }),
        ));
    }
    let stems = ["Synthetic Game (USA)", "Another One (Europe) (En,Fr)", "Z"];
    let mut n = 0;
    for (name, bytes) in sources() {
        for s in SYSTEMS {
            for (i, (look, slot_look)) in looks.iter().enumerate() {
                for stem in stems {
                    let ours = house_label::logo_label(&bytes, look.as_ref(), stem, s);
                    let theirs =
                        slot_make::logo_label(&bytes, slot_look.as_ref(), stem, platform(s));
                    assert!(
                        ours == theirs,
                        "{name} {s:?} look {i} {stem:?}: logo label differs"
                    );
                    n += usize::from(ours.is_some());
                }
            }
        }
    }
    assert!(n >= 300, "{n} logo labels compared");
}

#[test]
fn the_colour_helpers_match_slot_mini() {
    for hue in 0..360u16 {
        for luma in [0.0, 60.0, 109.9, 110.0, 200.0, 255.0] {
            assert_eq!(
                house_label::stops(hue, luma),
                slot_house::stops(hue, luma),
                "{hue} {luma}"
            );
        }
    }
    for i in 0..4096u32 {
        let rgb = [
            (i * 37 % 256) as u8,
            (i * 101 % 256) as u8,
            (i * 7 % 256) as u8,
        ];
        assert_eq!(
            house_label::pale_for(rgb),
            slot_house::pale_for(rgb),
            "{rgb:?}"
        );
        assert_eq!(
            house_label::rgb_to_hsl(rgb),
            slot_mini_ui::hue::rgb_to_hsl(rgb)
        );
    }
    for stem in [
        "",
        "A",
        "Synthetic Game (USA)",
        "Pokémon (Japan)",
        "[BIOS] x",
        "ゲーム",
    ] {
        assert_eq!(
            house_label::fallback_hue(stem),
            slot_mini_ui::hue::fallback_hue(stem),
            "{stem}"
        );
    }
    for (name, bytes) in sources() {
        let ours = house_label::logo_luma(&bytes);
        let theirs = slot_mini_ui::hue::logo_luma(&bytes);
        assert_eq!(ours.to_bits(), theirs.to_bits(), "{name}");
    }
}

fn decode_rgb_png(png: &[u8]) -> (u32, u32, Vec<u8>, Vec<[u8; 4]>) {
    let mut dec = png::Decoder::new(png);
    dec.set_transformations(png::Transformations::IDENTITY);
    let mut r = dec.read_info().unwrap();
    let mut buf = vec![0; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).unwrap();
    assert_eq!(info.color_type, png::ColorType::Rgb);
    assert_eq!(info.bit_depth, png::BitDepth::Eight);
    buf.truncate(info.buffer_size());
    // Chunk types, in order.
    let mut kinds = Vec::new();
    let mut at = 8;
    while at + 8 <= png.len() {
        let len = u32::from_be_bytes(png[at..at + 4].try_into().unwrap()) as usize;
        kinds.push(png[at + 4..at + 8].try_into().unwrap());
        at += 12 + len;
    }
    (info.width, info.height, buf, kinds)
}

#[test]
fn a_default_bake_is_the_cover_fit_flattened_onto_black() {
    let (w, h) = (300, 180);
    let mut src = scan_rgba(w, h);
    // Some translucency, so the flatten shows.
    for (i, p) in src.chunks_exact_mut(4).enumerate() {
        p[3] = (i % 256) as u8;
    }
    let png = common::png_rgba(w, h, &src, None);
    for s in SYSTEMS {
        let baked = bake::bake_label(&png, s, Crop::default()).unwrap();
        assert_eq!(
            baked,
            bake::bake_label(&png, s, Crop::default()).unwrap(),
            "deterministic"
        );
        let (bw, bh, rgb, kinds) = decode_rgb_png(&baked);
        assert_eq!((bw, bh), bake::export_size(s));
        assert_eq!(
            kinds,
            [*b"IHDR", *b"IDAT", *b"IEND"],
            "{s:?}: no ancillary chunks"
        );
        let want: Vec<u8> = label::cover_rgba(&src, w, h, bw, bh)
            .unwrap()
            .chunks_exact(4)
            .flat_map(|p| {
                let a = p[3] as u32;
                [0, 1, 2].map(|c| ((p[c] as u32 * a + 127) / 255) as u8)
            })
            .collect();
        assert!(rgb == want, "{s:?}: bake differs from cover + flatten");
    }
}

#[test]
fn the_crop_chooses_the_frame() {
    // Left half red, right half blue, wide: a GB frame (aspect ≈ 1.12) at zoom 1 is narrower than either half.
    let (w, h) = (900, 200);
    let src: Vec<u8> = (0..w * h)
        .flat_map(|i| {
            if i % w < w / 2 {
                [255, 0, 0, 255]
            } else {
                [0, 0, 255, 255]
            }
        })
        .collect();
    let png = common::png_rgba(w, h, &src, None);
    let all = |crop: Crop, want: [u8; 3]| {
        let (_, _, rgb, _) = decode_rgb_png(&bake::bake_label(&png, System::Gb, crop).unwrap());
        assert!(rgb.chunks_exact(3).all(|p| p == want), "{crop:?}");
    };
    all(
        Crop {
            zoom: 1.0,
            cx: 0.0,
            cy: 0.5,
        },
        [255, 0, 0],
    );
    all(
        Crop {
            zoom: 1.0,
            cx: 1.0,
            cy: 0.5,
        },
        [0, 0, 255],
    );
    all(
        Crop {
            zoom: 2.0,
            cx: 0.3,
            cy: 0.9,
        },
        [255, 0, 0],
    );
    // Out-of-range and NaN crops clamp instead of failing.
    all(
        Crop {
            zoom: f64::NAN,
            cx: -4.0,
            cy: f64::NAN,
        },
        [255, 0, 0],
    );
    // The middle at zoom 1 straddles the halves.
    let (_, _, rgb, _) =
        decode_rgb_png(&bake::bake_label(&png, System::Gb, Crop::default()).unwrap());
    assert!(rgb.chunks_exact(3).any(|p| p == [255, 0, 0]));
    assert!(rgb.chunks_exact(3).any(|p| p == [0, 0, 255]));
}

/// A stored-sideways image with a red block at the stored top-left; orientation 6 puts it top-right.
fn sideways() -> (Vec<u8>, u32, u32) {
    let (w, h) = (64, 128);
    let rgba = (0..w * h)
        .flat_map(|i| {
            let (x, y) = (i % w, i / w);
            if x < 16 && y < 16 {
                [255, 0, 0, 255]
            } else {
                [128, 128, 128, 255]
            }
        })
        .collect();
    (rgba, w, h)
}

#[test]
fn exif_orientation_is_applied_for_every_format() {
    let (rgba, w, h) = sideways();
    let exif = tiff_orientation(6);
    let (want, ww, wh) = label::orient(rgba.clone(), w, h, 6);
    assert_eq!((ww, wh), (128, 64));
    for (name, bytes, exact) in [
        ("png", common::png_rgba(w, h, &rgba, Some(6)), true),
        ("webp", webp(&rgba, w, h, true, Some(exif.clone())), true),
        (
            "webp_prefixed",
            webp(
                &rgba,
                w,
                h,
                true,
                Some([b"Exif\0\0".as_slice(), &exif].concat()),
            ),
            true,
        ),
        ("jpeg", jpeg(&rgba, w, h, false, Some(&exif)), false),
    ] {
        let (got, gw, gh) = bake::decode_image(&bytes).unwrap();
        assert_eq!((gw, gh), (ww, wh), "{name}");
        if exact {
            assert!(got == want, "{name}");
        } else {
            // JPEG is lossy: the red block is top-right, the top-left is grey.
            let at = |x: u32, y: u32| &got[((y * gw + x) * 4) as usize..][..3];
            assert!(
                at(gw - 8, 8)[0] > 200 && at(gw - 8, 8)[2] < 60,
                "{name}: {:?}",
                at(gw - 8, 8)
            );
            assert!(at(8, 8)[0].abs_diff(128) < 20, "{name}: {:?}", at(8, 8));
        }
    }
    // The bake keeps the turn but not the tag.
    let baked = bake::bake_label(
        &jpeg(&rgba, w, h, false, Some(&exif)),
        System::Gba,
        Crop::default(),
    )
    .unwrap();
    let (_, _, _, kinds) = decode_rgb_png(&baked);
    assert_eq!(kinds, [*b"IHDR", *b"IDAT", *b"IEND"]);
}

#[test]
fn probe_says_what_the_device_would_do() {
    let (rgba, w, h) = sideways();
    let p = bake::probe_label(&common::png_rgba(w, h, &rgba, Some(6)));
    assert!(p.ok && p.reason.is_none());
    assert_eq!(
        (p.width, p.height),
        (128, 64),
        "after the device's EXIF turn"
    );
    for (name, bytes) in sources() {
        let p = bake::probe_label(&bytes);
        assert_eq!(p.ok, label::decode_png_bytes(&bytes).is_some(), "{name}");
        assert_eq!(p.ok, p.reason.is_none(), "{name}");
        if name.starts_with("jpeg") {
            assert_eq!(p.reason.as_deref(), Some("a JPEG, not a PNG"));
        }
        if name.starts_with("webp") {
            assert_eq!(p.reason.as_deref(), Some("a WebP, not a PNG"));
        }
    }
}

#[test]
fn previews_shrink_to_the_longer_side() {
    let src = scan_rgba(1000, 500);
    let png = common::png_rgba(1000, 500, &src, None);
    let (px, w, h) = bake::decode_preview(&png, 256).unwrap();
    assert_eq!((w, h, px.len()), (256, 128, 256 * 128 * 4));
    let (px, w, h) = bake::decode_preview(&png, 4096).unwrap();
    assert_eq!((w, h), (1000, 500));
    assert!(px == src);
    let (_, w, h) = bake::decode_preview(&webp(&src, 1000, 500, false, None), 100).unwrap();
    assert_eq!((w, h), (100, 50));
    assert!(bake::decode_preview(b"nope", 100).is_err());
}

#[test]
fn header_defaults_name_the_header_outline() {
    let colour_only = common::gb_rom("COLOUR", b"", 0xc0, 0);
    let dmg = common::gb_rom("PLAIN", b"", 0x00, 0);
    let gba = common::gba_rom("ORANGE", b"BPRE");
    for (system, rom, outline) in [
        (System::Gbc, &colour_only, Outline::Rounded),
        (System::Gb, &dmg, Outline::Notched),
        (System::Gbc, &dmg, Outline::Notched),
        (System::Gba, &gba, Outline::Auto),
    ] {
        let header = common::header_of(rom);
        let c = shell::default_choice(system, header);
        assert_eq!(c.outline, outline, "{system:?}");
        let s = shell::shell_for(system, header, None);
        assert_eq!(c.colour, s.colour);
        // The choice draws exactly the header default.
        assert_eq!(shell::shell_for(system, header, Some(c)), s, "{system:?}");
        assert_eq!(
            shell::mould_for(system, header, Some(c)),
            shell::mould_for(system, header, None)
        );
    }
    // Colour-only paks default to clear.
    assert_eq!(
        shell::default_choice(System::Gbc, common::header_of(&colour_only)).finish,
        ShellFinish::Clear
    );
}
