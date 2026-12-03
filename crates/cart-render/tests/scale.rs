//! Gate 2 (DECISIONS D7): the k = 3 face, flattened and box-downscaled by 3, is close to the device face.
//!
//! For every row of the gate-1 fixture table, over pixels where either alpha > 0, composited over grey 128:
//! mean CIEDE2000 < 2.0 and mean |Δα| < 2. The test prints max ΔE, the max per-channel difference and the p99
//! per fixture. Failing rows write the pair to `target/scale-diff/`; `SCALE_DUMP=<dir>` writes every k = 3 face.

mod common;

use std::path::{Path, PathBuf};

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
