//! The checks of docs/research/02-vector-masters.md §4.5.

use std::path::{Path, PathBuf};

use cart_templates::{decode_device, svg, template_set, Sources, TEMPLATES};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn sources() -> Sources {
    Sources::in_repo(&root())
}

fn masks(k: u32) -> ([Vec<u8>; 3], usize) {
    let svgs = cart_templates::read_svgs(&sources().svgs).expect("the pinned SVGs");
    svg::render_masks([&svgs[0], &svgs[1], &svgs[2]], k)
}

fn device_mask(i: usize) -> Vec<u8> {
    let m = &svg::MASK_SVGS[i];
    decode_device(&sources().device.join(format!("{}.png", m.name)), m.w, m.h).unwrap()
}

#[test]
fn at_device_scale_the_masks_are_slot_minis() {
    let (masks, changed) = masks(1);
    assert_eq!(
        changed, 0,
        "the GB → GBC alpha copy changes nothing with resvg 0.48.1"
    );
    for (i, mask) in masks.iter().enumerate() {
        assert!(
            *mask == device_mask(i),
            "{} differs from slot-mini's",
            svg::MASK_SVGS[i].name
        );
    }
}

#[test]
fn at_3x_the_masks_box_down_to_the_device_masks() {
    let (masks, changed) = masks(3);
    assert_eq!(changed, 0);
    for (i, hi) in masks.iter().enumerate() {
        let m = &svg::MASK_SVGS[i];
        let dev = device_mask(i);
        let (w, hw) = (m.w as usize, 3 * m.w as usize);
        let (mut worst, mut edge) = (0u8, 0usize);
        for y in 0..m.h as usize {
            for x in 0..w {
                let block: Vec<u8> = (0..9)
                    .map(|j| hi[((3 * y + j / 3) * hw + 3 * x + j % 3) * 4 + 3])
                    .collect();
                let sum: u32 = block.iter().map(|&a| u32::from(a)).sum();
                let down = ((sum + 4) / 9) as u8;
                let want = dev[(y * w + x) * 4 + 3];
                let d = down.abs_diff(want);
                let uniform = block.iter().all(|&a| a == block[0]);
                if (want == 0 || want == 255) && uniform {
                    assert_eq!(d, 0, "{} at {x},{y}: interior pixel moved", m.name);
                } else {
                    assert!(d <= 32, "{} at {x},{y}: |Δα| {d} on the edge", m.name);
                    worst = worst.max(d);
                    edge += usize::from(d > 0);
                }
            }
        }
        println!("{}: edge |Δα| max {worst} on {edge} pixels", m.name);
    }
}

#[test]
fn the_set_has_every_template_at_3x() {
    let set = template_set(&sources(), 3).unwrap();
    assert_eq!(set.len(), TEMPLATES.len());
    for (t, (name, w, h, alias)) in set.iter().zip(TEMPLATES) {
        match t {
            None => assert!(alias.is_some(), "{name} is missing"),
            Some(t) => {
                assert_eq!((t.name, t.w, t.h), (name, 3 * w, 3 * h));
                assert_eq!(t.rgba.len(), (t.w * t.h * 4) as usize);
            }
        }
    }
}

#[test]
fn the_clear_shells_are_the_neutral_ones() {
    for (name, w, h, alias) in TEMPLATES {
        if let Some(alias) = alias {
            let a = decode_device(&sources().device.join(format!("{name}.png")), w, h).unwrap();
            let b = decode_device(&sources().device.join(format!("{alias}.png")), w, h).unwrap();
            assert!(a == b, "{name} is no longer {alias}");
        }
    }
}

/// The painted layers resampled to 3× and boxed back down stay close to the device layers. Compared
/// premultiplied, unmasked, over pixels with alpha in either, so outline pixels count too (D5's 0.4–0.6 / p99 4.1
/// was measured inside the mask). Measured here: shells and interiors mean 0.49–0.77, p99 7–11; the board, which
/// is fine PCB detail, mean 1.92, p99 22. The bounds catch a broken resampler, not a 1-level drift.
#[test]
fn the_painted_layers_round_trip() {
    let set = template_set(&sources(), 3).unwrap();
    for (t, (name, w, h, _)) in set.iter().zip(TEMPLATES).skip(3) {
        let Some(t) = t else { continue };
        let dev = decode_device(&sources().device.join(format!("{name}.png")), w, h).unwrap();
        let (w, h, hw) = (w as usize, h as usize, t.w as usize);
        let mut diffs = Vec::new();
        let mut alpha_max = 0u32;
        for y in 0..h {
            for x in 0..w {
                let mut acc = [0u32; 4];
                for j in 0..9 {
                    let p = &t.rgba[((3 * y + j / 3) * hw + 3 * x + j % 3) * 4..][..4];
                    for c in 0..3 {
                        acc[c] += u32::from(p[c]) * u32::from(p[3]);
                    }
                    acc[3] += u32::from(p[3]);
                }
                let d = &dev[(y * w + x) * 4..][..4];
                if acc[3] == 0 && d[3] == 0 {
                    continue;
                }
                let a = (acc[3] + 4) / 9;
                alpha_max = alpha_max.max(a.abs_diff(u32::from(d[3])));
                for c in 0..3 {
                    let ours = (acc[c] + 4 * 255) / (9 * 255);
                    let theirs = (u32::from(d[c]) * u32::from(d[3]) + 127) / 255;
                    diffs.push(ours.abs_diff(theirs));
                }
            }
        }
        diffs.sort_unstable();
        let mean = diffs.iter().map(|&d| f64::from(d)).sum::<f64>() / diffs.len() as f64;
        let p99 = diffs[diffs.len() * 99 / 100];
        println!(
            "{name}: premultiplied RGB mean {mean:.3}, p99 {p99}, max {}; alpha max {alpha_max}",
            diffs.last().unwrap()
        );
        assert!(
            mean < 2.5 && p99 <= 24,
            "{name} drifted: mean {mean:.3}, p99 {p99}"
        );
    }
}

#[test]
fn a_changed_svg_is_refused() {
    let dir = std::env::temp_dir().join(format!("cart-templates-sha-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for m in &svg::MASK_SVGS {
        let text = std::fs::read_to_string(sources().svgs.join(m.file)).unwrap();
        std::fs::write(dir.join(m.file), text).unwrap();
    }
    assert!(cart_templates::read_svgs(&dir).is_ok());
    let gb = dir.join("gb_cart.svg");
    let text = std::fs::read_to_string(&gb)
        .unwrap()
        .replace("233.5", "233.6");
    std::fs::write(&gb, text).unwrap();
    let err = cart_templates::read_svgs(&dir).unwrap_err();
    assert!(err.0.contains("sha256"), "{err}");
    std::fs::remove_dir_all(&dir).unwrap();
}
