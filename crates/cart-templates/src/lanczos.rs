//! A deterministic Lanczos-3 upscale by 3 for the painted device layers (DECISIONS D5). New code: slot and
//! slot-mini have no resampler for this.
//!
//! Pixel centres are aligned: output pixel `j` samples the source at `(j + 0.5) / 3 − 0.5`, so output `3i + 1`
//! lands on source pixel `i` exactly and outputs `3i` and `3i + 2` sample at `i ∓ 1/3`. The weights are integer
//! tables summing to 2^14 (checked against `sin` in a test), so the result does not depend on the host's libm.
//! Filtering is separable and premultiplied, in integers; edges clamp.

/// Fixed-point scale of one weight table.
pub const ONE: i64 = 1 << 14;

/// Lanczos-3 at offsets −3..=2 from source pixel `i`, sampling at `i − 1/3` (output `3i`).
pub const BEFORE: [i64; 6] = [208, -1536, 6265, 13336, -2400, 511];
/// Offsets −2..=3, sampling at `i + 1/3` (output `3i + 2`): `BEFORE` mirrored.
pub const AFTER: [i64; 6] = [511, -2400, 13336, 6265, -1536, 208];

/// One output sample along a line of `n` source values read through `at`.
fn tap(j: usize, n: usize, at: impl Fn(usize) -> i64) -> i64 {
    let i = (j / 3) as i64;
    let clamp = |o: i64| at((i + o).clamp(0, n as i64 - 1) as usize);
    match j % 3 {
        0 => (-3..=2).zip(BEFORE).map(|(o, w)| w * clamp(o)).sum(),
        1 => ONE * clamp(0),
        _ => (-2..=3).zip(AFTER).map(|(o, w)| w * clamp(o)).sum(),
    }
}

/// Upscale straight RGBA `w × h` by 3 with Lanczos-3, premultiplied. Pixels whose alpha rounds to 0 come out
/// as transparent black; colours are clamped to the valid range before unpremultiplying.
pub fn upscale3(rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (w, h) = (w as usize, h as usize);
    assert_eq!(rgba.len(), w * h * 4);
    let (ow, oh) = (w * 3, h * 3);

    // Premultiplied, with alpha in the same units (a·255) so colour and alpha filter alike.
    let pre: Vec<i64> = rgba
        .chunks_exact(4)
        .flat_map(|p| {
            let a = i64::from(p[3]);
            [
                i64::from(p[0]) * a,
                i64::from(p[1]) * a,
                i64::from(p[2]) * a,
                a * 255,
            ]
        })
        .collect();

    // Rows: w → ow. Values are scaled by ONE.
    let mut wide = vec![0i64; ow * h * 4];
    for y in 0..h {
        for x in 0..ow {
            for c in 0..4 {
                wide[(y * ow + x) * 4 + c] = tap(x, w, |sx| pre[(y * w + sx) * 4 + c]);
            }
        }
    }

    // Columns: h → oh. Values are scaled by ONE².
    let mut out = vec![0u8; ow * oh * 4];
    let unit = ONE * ONE;
    for y in 0..oh {
        for x in 0..ow {
            let v: [i64; 4] = std::array::from_fn(|c| tap(y, h, |sy| wide[(sy * ow + x) * 4 + c]));
            let a_sum = v[3];
            let alpha = ((a_sum + unit * 255 / 2).div_euclid(unit * 255)).clamp(0, 255);
            let px = &mut out[(y * ow + x) * 4..][..4];
            if alpha == 0 {
                continue;
            }
            for c in 0..3 {
                // straight = (Σ w·c·a) / (Σ w·a·255) · 255
                let s = (v[c].max(0) * 255 + a_sum / 2) / a_sum;
                px[c] = s.clamp(0, 255) as u8;
            }
            px[3] = alpha as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lanczos3(x: f64) -> f64 {
        let sinc = |x: f64| {
            if x == 0.0 {
                1.0
            } else {
                (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)
            }
        };
        if x.abs() < 3.0 {
            sinc(x) * sinc(x / 3.0)
        } else {
            0.0
        }
    }

    #[test]
    fn the_tables_are_lanczos_3_normalised_to_one() {
        let raw: Vec<f64> = (-3..=2).map(|o| lanczos3(o as f64 + 1.0 / 3.0)).collect();
        let total: f64 = raw.iter().sum();
        let mut want: Vec<i64> = raw
            .iter()
            .map(|w| (w / total * ONE as f64).round() as i64)
            .collect();
        // Rounding leaves the sum one short; the centre tap takes the remainder.
        let short = ONE - want.iter().sum::<i64>();
        want[3] += short;
        assert_eq!(want, BEFORE);
        assert_eq!(BEFORE.iter().sum::<i64>(), ONE);
        let mut mirrored = BEFORE;
        mirrored.reverse();
        assert_eq!(mirrored, AFTER);
    }

    #[test]
    fn a_flat_image_stays_flat() {
        let px = [37u8, 200, 90, 255];
        let src: Vec<u8> = px.iter().copied().cycle().take(7 * 5 * 4).collect();
        let out = upscale3(&src, 7, 5);
        assert_eq!(out.len(), 21 * 15 * 4);
        assert!(out.chunks_exact(4).all(|p| p == px));
    }

    #[test]
    fn the_centre_of_each_block_is_the_source_pixel() {
        let (w, h) = (9u32, 6u32);
        let src: Vec<u8> = (0..w * h)
            .flat_map(|i| {
                [
                    (i * 29 % 256) as u8,
                    (i * 71 % 256) as u8,
                    (i * 13 % 256) as u8,
                    255,
                ]
            })
            .collect();
        let out = upscale3(&src, w, h);
        for y in 0..h {
            for x in 0..w {
                let s = ((y * w + x) * 4) as usize;
                let d = (((3 * y + 1) * 3 * w + 3 * x + 1) * 4) as usize;
                assert_eq!(out[d..d + 4], src[s..s + 4], "pixel {x},{y}");
            }
        }
    }

    #[test]
    fn transparent_stays_transparent_and_colour_under_it_does_not_leak() {
        // A red opaque square on a transparent field whose hidden colour is green.
        let (w, h) = (12u32, 12u32);
        let src: Vec<u8> = (0..w * h)
            .flat_map(|i| {
                let (x, y) = (i % w, i / w);
                if (4..8).contains(&x) && (4..8).contains(&y) {
                    [255, 0, 0, 255]
                } else {
                    [0, 255, 0, 0]
                }
            })
            .collect();
        let out = upscale3(&src, w, h);
        for p in out.chunks_exact(4) {
            assert_eq!(p[1], 0, "no green from under alpha 0: {p:?}");
        }
        assert_eq!(&out[..4], &[0, 0, 0, 0]);
    }
}
