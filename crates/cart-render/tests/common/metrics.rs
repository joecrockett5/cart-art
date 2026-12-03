//! Image metrics for gate 2 (DECISIONS D7): box downscale, compositing over grey, CIEDE2000.

/// Straight RGBA `w × h` averaged over k × k blocks, premultiplied, as f64 `[r·a, g·a, b·a, a]` per pixel with
/// colour and alpha in 0..=1. `w` and `h` must be multiples of k.
pub fn box_down(rgba: &[u8], w: u32, h: u32, k: u32) -> Vec<[f64; 4]> {
    let (ow, oh) = (w / k, h / k);
    let mut out = vec![[0.0; 4]; (ow * oh) as usize];
    for y in 0..h {
        for x in 0..w {
            let p = &rgba[((y * w + x) * 4) as usize..][..4];
            let a = f64::from(p[3]) / 255.0;
            let o = &mut out[((y / k) * ow + x / k) as usize];
            for c in 0..3 {
                o[c] += f64::from(p[c]) / 255.0 * a;
            }
            o[3] += a;
        }
    }
    let n = f64::from(k * k);
    for o in &mut out {
        for v in o.iter_mut() {
            *v /= n;
        }
    }
    out
}

/// Straight RGBA as premultiplied f64 (k = 1).
pub fn premultiplied(rgba: &[u8]) -> Vec<[f64; 4]> {
    rgba.chunks_exact(4)
        .map(|p| {
            let a = f64::from(p[3]) / 255.0;
            [
                f64::from(p[0]) / 255.0 * a,
                f64::from(p[1]) / 255.0 * a,
                f64::from(p[2]) / 255.0 * a,
                a,
            ]
        })
        .collect()
}

/// A premultiplied pixel over mid-grey (128), as sRGB 0..=255.
pub fn over_grey(p: [f64; 4]) -> [f64; 3] {
    let grey = 128.0 / 255.0;
    std::array::from_fn(|c| (p[c] + grey * (1.0 - p[3])) * 255.0)
}

fn srgb_to_linear(c: f64) -> f64 {
    let c = c / 255.0;
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// sRGB (0..=255) to CIELAB (D65).
pub fn lab(rgb: [f64; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(srgb_to_linear);
    let x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    let y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    let z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
    let f = |t: f64| {
        if t > 216.0 / 24389.0 {
            t.cbrt()
        } else {
            (24389.0 / 27.0 * t + 16.0) / 116.0
        }
    };
    let (fx, fy, fz) = (f(x), f(y), f(z));
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

/// CIEDE2000 colour difference (Sharma, Wu and Dalal 2005), kL = kC = kH = 1.
pub fn ciede2000(lab1: [f64; 3], lab2: [f64; 3]) -> f64 {
    use std::f64::consts::PI;
    let [l1, a1, b1] = lab1;
    let [l2, a2, b2] = lab2;
    let c1 = (a1 * a1 + b1 * b1).sqrt();
    let c2 = (a2 * a2 + b2 * b2).sqrt();
    let cbar7 = ((c1 + c2) / 2.0).powi(7);
    let g = 0.5 * (1.0 - (cbar7 / (cbar7 + 25f64.powi(7))).sqrt());
    let (a1p, a2p) = ((1.0 + g) * a1, (1.0 + g) * a2);
    let (c1p, c2p) = ((a1p * a1p + b1 * b1).sqrt(), (a2p * a2p + b2 * b2).sqrt());
    let hue = |b: f64, a: f64| {
        if a == 0.0 && b == 0.0 {
            0.0
        } else {
            let h = b.atan2(a).to_degrees();
            if h < 0.0 {
                h + 360.0
            } else {
                h
            }
        }
    };
    let (h1p, h2p) = (hue(b1, a1p), hue(b2, a2p));
    let dl = l2 - l1;
    let dc = c2p - c1p;
    let dh = if c1p * c2p == 0.0 {
        0.0
    } else if (h2p - h1p).abs() <= 180.0 {
        h2p - h1p
    } else if h2p - h1p > 180.0 {
        h2p - h1p - 360.0
    } else {
        h2p - h1p + 360.0
    };
    let dhh = 2.0 * (c1p * c2p).sqrt() * (dh.to_radians() / 2.0).sin();
    let lbar = (l1 + l2) / 2.0;
    let cbarp = (c1p + c2p) / 2.0;
    let hbarp = if c1p * c2p == 0.0 {
        h1p + h2p
    } else if (h1p - h2p).abs() <= 180.0 {
        (h1p + h2p) / 2.0
    } else if h1p + h2p < 360.0 {
        (h1p + h2p + 360.0) / 2.0
    } else {
        (h1p + h2p - 360.0) / 2.0
    };
    let t = 1.0 - 0.17 * (hbarp - 30.0).to_radians().cos()
        + 0.24 * (2.0 * hbarp).to_radians().cos()
        + 0.32 * (3.0 * hbarp + 6.0).to_radians().cos()
        - 0.20 * (4.0 * hbarp - 63.0).to_radians().cos();
    let dtheta = 30.0 * (-((hbarp - 275.0) / 25.0).powi(2)).exp();
    let cbarp7 = cbarp.powi(7);
    let rc = 2.0 * (cbarp7 / (cbarp7 + 25f64.powi(7))).sqrt();
    let sl = 1.0 + 0.015 * (lbar - 50.0).powi(2) / (20.0 + (lbar - 50.0).powi(2)).sqrt();
    let sc = 1.0 + 0.045 * cbarp;
    let sh = 1.0 + 0.015 * cbarp * t;
    let rt = -(2.0 * dtheta * PI / 180.0).sin() * rc;
    ((dl / sl).powi(2) + (dc / sc).powi(2) + (dhh / sh).powi(2) + rt * (dc / sc) * (dhh / sh))
        .sqrt()
}

/// Gate 2's comparison of two premultiplied images of the same size.
#[derive(Debug, Default, Clone, Copy)]
pub struct Score {
    /// Pixels compared: alpha > 0 in either.
    pub pixels: usize,
    pub mean_de: f64,
    pub max_de: f64,
    /// Mean |Δα| in 0..=255 levels.
    pub mean_da: f64,
    /// Max and 99th percentile per-channel difference over grey, 0..=255 levels (alpha included).
    pub max_channel: f64,
    pub p99_channel: f64,
}

pub fn compare(a: &[[f64; 4]], b: &[[f64; 4]]) -> Score {
    assert_eq!(a.len(), b.len());
    let mut s = Score::default();
    let mut channels = Vec::new();
    let (mut de_sum, mut da_sum) = (0.0, 0.0);
    for (p, q) in a.iter().zip(b) {
        if p[3] <= 0.0 && q[3] <= 0.0 {
            continue;
        }
        s.pixels += 1;
        let (gp, gq) = (over_grey(*p), over_grey(*q));
        let de = ciede2000(lab(gp), lab(gq));
        de_sum += de;
        s.max_de = s.max_de.max(de);
        let da = (p[3] - q[3]).abs() * 255.0;
        da_sum += da;
        for c in 0..3 {
            channels.push((gp[c] - gq[c]).abs());
        }
        channels.push(da);
    }
    if s.pixels == 0 {
        return s;
    }
    s.mean_de = de_sum / s.pixels as f64;
    s.mean_da = da_sum / s.pixels as f64;
    channels.sort_by(f64::total_cmp);
    s.max_channel = *channels.last().unwrap();
    s.p99_channel = channels[channels.len() * 99 / 100];
    s
}
