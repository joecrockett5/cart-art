//! Gate 2 (DECISIONS D7): the k = 3 face, flattened and box-downscaled by 3, is close to the device face.
//!
//! For every row of the gate-1 fixture table, over pixels where either alpha > 0, composited over grey 128:
//! mean CIEDE2000 < 2.0 and mean |Δα| < 2. The test prints max ΔE, the max per-channel difference and the p99
//! per fixture. Failing rows write the pair to `target/scale-diff/`; `SCALE_DUMP=<dir>` writes every k = 3 face.

mod common;

use std::path::{Path, PathBuf};

use cart_render::canvas::Sprite;
use cart_render::compose::{self, Compose};
use cart_render::templates;
use common::fixtures;
use common::metrics::{self, Score};

const MAX_MEAN_DE: f64 = 2.0;
const MAX_MEAN_DA: f64 = 2.0;

fn diff_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/scale-diff")
}

#[test]
fn hires_faces_box_down_to_the_device_faces() {
    let (hires, device) = (templates::hires(), templates::device());
    let k = hires.k;
    let mut failures = Vec::new();
    let mut worst = Score::default();
    println!(
        "{:<28} {:>7} {:>7} {:>7} {:>7} {:>6} {:>5}",
        "fixture", "pixels", "meanΔE", "maxΔE", "mean|Δα|", "maxch", "p99"
    );
    for f in fixtures::all() {
        let built = f.build();
        let spec = f.spec(&built);
        let lo = spec.flat(device);
        let hi = spec.flat(hires);
        assert_eq!((hi.w, hi.h), (lo.w * k, lo.h * k), "{}", f.name);
        let down = metrics::box_down(&hi.rgba, hi.w, hi.h, k);
        let s = metrics::compare(&down, &metrics::premultiplied(&lo.rgba));
        println!(
            "{:<28} {:>7} {:>7.3} {:>7.2} {:>7.3} {:>6.1} {:>5.1}",
            f.name, s.pixels, s.mean_de, s.max_de, s.mean_da, s.max_channel, s.p99_channel
        );
        worst.mean_de = worst.mean_de.max(s.mean_de);
        worst.max_de = worst.max_de.max(s.max_de);
        worst.mean_da = worst.mean_da.max(s.mean_da);
        worst.max_channel = worst.max_channel.max(s.max_channel);
        worst.p99_channel = worst.p99_channel.max(s.p99_channel);
        if let Some(dir) = std::env::var_os("SCALE_DUMP") {
            let dir = PathBuf::from(dir);
            std::fs::create_dir_all(&dir).unwrap();
            common::write_png(
                &dir.join(format!("{}@3x.png", f.name)),
                hi.w,
                hi.h,
                &hi.rgba,
            );
        }
        if s.mean_de >= MAX_MEAN_DE || s.mean_da >= MAX_MEAN_DA {
            let dir = diff_dir();
            std::fs::create_dir_all(&dir).unwrap();
            common::write_png(
                &dir.join(format!("{}-device.png", f.name)),
                lo.w,
                lo.h,
                &lo.rgba,
            );
            common::write_png(
                &dir.join(format!("{}-hires.png", f.name)),
                hi.w,
                hi.h,
                &hi.rgba,
            );
            failures.push(format!("{}: {s:?}", f.name));
        }
    }
    println!(
        "gate 2 worst: mean ΔE {:.3}, max ΔE {:.2}, mean |Δα| {:.3}, max channel {:.1}, p99 {:.1}",
        worst.mean_de, worst.max_de, worst.mean_da, worst.max_channel, worst.p99_channel
    );
    assert!(
        failures.is_empty(),
        "gate 2: {} rows over tolerance (pairs in {}):\n{}",
        failures.len(),
        diff_dir().display(),
        failures.join("\n")
    );
}

/// D7's second check: the real 1000 px path (fill 90%, no shadow), the face's fitted rectangle cropped and
/// box-downscaled to device size, against the device face. Thresholds are set from the first measurement (D7):
/// worst row mean ΔE 0.901 (label_tall_alpha), worst mean |Δα| 0.535 (GBC rounded), about 1.7× headroom.
const PATH_MAX_MEAN_DE: f64 = 1.5;
const PATH_MAX_MEAN_DA: f64 = 1.0;

#[test]
fn the_1000px_output_boxes_down_to_the_device_faces() {
    let settings = Compose {
        shadow: false,
        ..Compose::default()
    };
    let mut failures = Vec::new();
    let mut worst = Score::default();
    println!(
        "{:<28} {:>7} {:>7} {:>7} {:>7} {:>6} {:>5}",
        "fixture (1000 px)", "pixels", "meanΔE", "maxΔE", "mean|Δα|", "maxch", "p99"
    );
    for f in fixtures::all() {
        let built = f.build();
        let spec = f.spec(&built);
        let lo = spec.flat(templates::device());
        let out = cart_render::render_rgba(&spec, settings);
        let size = compose::SIZE;
        // The face's own rectangle, fitted and centred. The alpha bounding box lies inside it (the GB templates
        // have clear margins), so the rectangle, not the bounding box, maps onto the device face.
        let (w, h) = compose::fitted(lo.w * 3, lo.h * 3, settings.fit());
        let (x0, y0) = ((size - w) / 2, (size - h) / 2);
        let alpha_at = |x: u32, y: u32| out[((y * size + x) * 4 + 3) as usize];
        let (mut bx0, mut by0, mut bx1, mut by1) = (size, size, 0, 0);
        for y in 0..size {
            for x in 0..size {
                if alpha_at(x, y) > 0 {
                    (bx0, by0, bx1, by1) = (bx0.min(x), by0.min(y), bx1.max(x + 1), by1.max(y + 1));
                }
            }
        }
        assert!(
            bx0 >= x0 && by0 >= y0 && bx1 <= x0 + w && by1 <= y0 + h,
            "{}: bounding box {:?} outside the face at {:?}",
            f.name,
            (bx0, by0, bx1, by1),
            (x0, y0, x0 + w, y0 + h)
        );
        let crop: Vec<u8> = (y0..y0 + h)
            .flat_map(|y| {
                out[((y * size + x0) * 4) as usize..((y * size + x0 + w) * 4) as usize].to_vec()
            })
            .collect();
        let down = Sprite::from_rgba(w, h, &crop).resized(lo.w, lo.h);
        let down: Vec<[f64; 4]> = down
            .px
            .iter()
            .map(|&p| {
                [p >> 16 & 0xFF, p >> 8 & 0xFF, p & 0xFF, p >> 24].map(|v| f64::from(v) / 255.0)
            })
            .collect();
        let s = metrics::compare(&down, &metrics::premultiplied(&lo.rgba));
        println!(
            "{:<28} {:>7} {:>7.3} {:>7.2} {:>7.3} {:>6.1} {:>5.1}",
            f.name, s.pixels, s.mean_de, s.max_de, s.mean_da, s.max_channel, s.p99_channel
        );
        worst.mean_de = worst.mean_de.max(s.mean_de);
        worst.max_de = worst.max_de.max(s.max_de);
        worst.mean_da = worst.mean_da.max(s.mean_da);
        worst.max_channel = worst.max_channel.max(s.max_channel);
        worst.p99_channel = worst.p99_channel.max(s.p99_channel);
        if s.mean_de >= PATH_MAX_MEAN_DE || s.mean_da >= PATH_MAX_MEAN_DA {
            failures.push(format!("{}: {s:?}", f.name));
        }
    }
    println!(
        "gate 2 (1000 px) worst: mean ΔE {:.3}, max ΔE {:.2}, mean |Δα| {:.3}, max channel {:.1}, p99 {:.1}",
        worst.mean_de, worst.max_de, worst.mean_da, worst.max_channel, worst.p99_channel
    );
    assert!(
        failures.is_empty(),
        "gate 2 (1000 px):\n{}",
        failures.join("\n")
    );
}

/// The smaller sizes the app offers (`OUTPUT_SIZES` in web/src/types.ts, DECISIONS D15).
const SMALLER_SIZES: [u32; 7] = [800, 600, 512, 400, 300, 256, 200];
/// Set from the first measurement: worst mean ΔE 0.418, worst mean |Δα| 0.110, about 1.8× headroom.
const SMALL_MAX_MEAN_DE: f64 = 0.75;
const SMALL_MAX_MEAN_DA: f64 = 0.2;

/// D15: the cart drawn at a smaller size S (default fill, no shadow) is close to the cart in the 1000 px image
/// box-downscaled to the same rectangle. Each cart is cropped to its fitted rectangle first, so the comparison
/// doesn't count the half-pixel by which centring differs between sizes. Premultiplied, over pixels where either
/// alpha > 0. The shadow only scales with F (unit tests in `compose`).
#[test]
fn smaller_sizes_match_the_1000px_image_boxed_down() {
    let crop = |s: &Sprite, size: u32, w: u32, h: u32| -> Sprite {
        let (x0, y0) = ((size - w) / 2, (size - h) / 2);
        let mut out = Sprite::new(w, h);
        for y in 0..h {
            for x in 0..w {
                out.px[(y * w + x) as usize] = s.px[((y0 + y) * size + x0 + x) as usize];
            }
        }
        out
    };
    let floats = |s: &Sprite| -> Vec<[f64; 4]> {
        s.px.iter()
            .map(|&p| {
                [p >> 16 & 0xFF, p >> 8 & 0xFF, p & 0xFF, p >> 24].map(|v| f64::from(v) / 255.0)
            })
            .collect()
    };
    let big_settings = Compose {
        shadow: false,
        ..Compose::default()
    };
    let mut failures = Vec::new();
    let mut worst = Score::default();
    for f in fixtures::all() {
        let built = f.build();
        let spec = f.spec(&built);
        let face = spec.flat_sprite(templates::hires());
        let (bw, bh) = compose::fitted(face.w, face.h, big_settings.fit());
        let big = crop(
            &compose::compose(&face, big_settings),
            compose::SIZE,
            bw,
            bh,
        );
        for size in SMALLER_SIZES {
            let settings = Compose {
                size,
                ..big_settings
            };
            let out = compose::compose(&face, settings);
            assert_eq!((out.w, out.h), (size, size), "{} at {size}", f.name);
            let (w, h) = compose::fitted(face.w, face.h, settings.fit());
            let s = metrics::compare(
                &floats(&crop(&out, size, w, h)),
                &floats(&big.resized(w, h)),
            );
            worst.mean_de = worst.mean_de.max(s.mean_de);
            worst.max_de = worst.max_de.max(s.max_de);
            worst.mean_da = worst.mean_da.max(s.mean_da);
            worst.max_channel = worst.max_channel.max(s.max_channel);
            worst.p99_channel = worst.p99_channel.max(s.p99_channel);
            if s.mean_de >= SMALL_MAX_MEAN_DE || s.mean_da >= SMALL_MAX_MEAN_DA {
                failures.push(format!("{} at {size}: {s:?}", f.name));
            }
        }
    }
    println!(
        "smaller sizes worst: mean ΔE {:.3}, max ΔE {:.2}, mean |Δα| {:.3}, max channel {:.1}, p99 {:.1}",
        worst.mean_de, worst.max_de, worst.mean_da, worst.max_channel, worst.p99_channel
    );
    assert!(
        failures.is_empty(),
        "smaller sizes:\n{}",
        failures.join("\n")
    );
}

/// Sharma, Wu and Dalal's CIEDE2000 test data, pairs 1, 7, 17 and 25, and the colour pipeline's identities.
#[test]
fn the_metric_is_ciede2000() {
    for (l1, l2, want) in [
        ([50.0, 2.6772, -79.7751], [50.0, 0.0, -82.7485], 2.0425),
        ([50.0, 0.0, 0.0], [50.0, -1.0, 2.0], 2.3669),
        ([50.0, 2.5, 0.0], [73.0, 25.0, -18.0], 27.1492),
        (
            [60.2574, -34.0099, 36.2677],
            [60.4626, -34.1751, 39.4387],
            1.2644,
        ),
    ] {
        let got = metrics::ciede2000(l1, l2);
        assert!((got - want).abs() < 1e-4, "{got} vs {want}");
    }
    let white = metrics::lab([255.0; 3]);
    assert!((white[0] - 100.0).abs() < 1e-3 && white[1].abs() < 1e-2 && white[2].abs() < 1e-2);
    // A transparent pixel is grey; an opaque one is itself.
    assert_eq!(metrics::over_grey([0.0; 4]), [128.0; 3]);
    let same = metrics::compare(&[[0.5, 0.25, 0.0, 1.0]], &[[0.5, 0.25, 0.0, 1.0]]);
    assert_eq!((same.pixels, same.mean_de, same.mean_da), (1, 0.0, 0.0));
}
