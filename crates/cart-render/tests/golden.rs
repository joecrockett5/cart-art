//! Gate 3 (.claude/rules/testing.md): a fixed set of 1000 px PNGs in `tests/golden/`, compared byte for byte.
//!
//! Each golden is a gate-1 fixture row plus settings. Next to `<name>.png` the test keeps `<name>.json` (the
//! spec and settings as the web app sends them, header in hex) and, for imported art, `<name>.label.png`, so the
//! wasm build can be checked against the same goldens from Vitest. All inputs are synthetic.
//!
//! A failure writes `<name>-got.png`, `<name>-want.png` and `<name>-diff.png` (|Δ| × 8, alpha forced opaque) to
//! `target/golden-diff/`. `UPDATE_GOLDEN=1 cargo test -p cart-render --test golden` regenerates everything.

mod common;

use std::path::{Path, PathBuf};

use cart_render::compose::{Compose, SIZE};
use cart_render::shell::{Outline, ShellChoice, ShellFinish};
use common::fixtures::{self, Fixture};

/// The goldens: (name, fixture row, settings).
fn goldens() -> Vec<(&'static str, &'static str, Compose)> {
    let d = Compose::default();
    vec![
        ("gba_solid", "gba_solid_choice", d),
        ("gba_clear", "gba_clear_choice", d),
        ("gb_notched_glitter", "gb_notched_glitter", d),
        ("gb_header_default", "gb_dmg", d),
        ("gba_glitter_alpha_label", "label_tall_alpha", d),
        (
            "gbc_clear_label_padded",
            "label_gbc_clear",
            Compose {
                size: SIZE,
                fill_percent: 70.0,
                padding_px: 50,
                shadow: true,
                shadow_strength: 100,
                background: None,
            },
        ),
        (
            "gba_long_title_no_shadow",
            "gba_long_title",
            Compose { shadow: false, ..d },
        ),
        (
            "gbc_bare_full",
            "bare_gbc",
            Compose {
                size: SIZE,
                fill_percent: 100.0,
                padding_px: 0,
                shadow: true,
                shadow_strength: 20,
                background: None,
            },
        ),
    ]
}

fn golden_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden")
}

fn diff_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/golden-diff")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn shell_json(c: &ShellChoice) -> String {
    let outline = match c.outline {
        Outline::Auto => "auto",
        Outline::Notched => "notched",
        Outline::Rounded => "rounded",
    };
    let finish = match c.finish {
        ShellFinish::Solid => "solid",
        ShellFinish::Clear => "clear",
        ShellFinish::Glitter => "glitter",
    };
    format!(
        r#"{{"outline":"{outline}","colour":"{}","finish":"{finish}"}}"#,
        hex(&c.colour)
    )
}

/// The inputs as JSON (`CartSpec` and `Settings` field names from web/src). Stems here are ASCII without quotes.
fn inputs_json(name: &str, f: &Fixture, header: &[u8], has_art: bool, s: Compose) -> String {
    let label = match (&f.label, has_art) {
        (fixtures::Label::Bare, _) => "none".to_string(),
        (_, true) => format!("{name}.label.png"),
        _ => "text".to_string(),
    };
    let shell = f.choice.as_ref().map_or("null".to_string(), shell_json);
    format!(
        concat!(
            "{{\n",
            "  \"system\": \"{}\",\n",
            "  \"stem\": \"{}\",\n",
            "  \"header\": \"{}\",\n",
            "  \"shell\": {},\n",
            "  \"label\": \"{}\",\n",
            "  \"settings\": {{\"fillPercent\": {}, \"paddingPx\": {}, \"shadow\": {}, \"shadowStrength\": {}}}\n",
            "}}\n"
        ),
        common::system_name(f.system),
        f.stem,
        hex(header),
        shell,
        label,
        s.fill_percent,
        s.padding_px,
        s.shadow,
        s.shadow_strength
    )
}

fn decode(png_bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    let mut dec = png::Decoder::new(png_bytes);
    dec.set_transformations(png::Transformations::normalize_to_color8());
    let mut r = dec.read_info().expect("a golden decodes");
    let mut buf = vec![0; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).expect("a golden decodes");
    buf.truncate(info.buffer_size());
    (info.width, info.height, buf)
}

/// Compare a file with what it should hold, or write it under UPDATE_GOLDEN. Returns a failure message.
fn check_file(path: &Path, want: &[u8], update: bool) -> Option<String> {
    if update {
        std::fs::write(path, want).unwrap();
        return None;
    }
    match std::fs::read(path) {
        Ok(have) if have == want => None,
        Ok(_) => Some(format!("{} is stale", path.display())),
        Err(e) => Some(format!("{}: {e}", path.display())),
    }
}

#[test]
fn the_1000px_output_matches_the_goldens() {
    let update = std::env::var_os("UPDATE_GOLDEN").is_some_and(|v| v != "0");
    let dir = golden_dir();
    std::fs::create_dir_all(&dir).unwrap();
    let all = fixtures::all();
    let mut failures = Vec::new();
    for (name, row, settings) in goldens() {
        let f = all.iter().find(|f| f.name == row).expect("a fixture row");
        let built = f.build();
        let spec = f.spec(&built);
        let got = cart_render::render_png(&spec, settings);
        // Determinism: a second render is byte-identical.
        assert_eq!(
            got,
            cart_render::render_png(&spec, settings),
            "{name}: not deterministic"
        );

        let json = inputs_json(name, f, spec.header, built.png.is_some(), settings);
        failures.extend(check_file(
            &dir.join(format!("{name}.json")),
            json.as_bytes(),
            update,
        ));
        if let Some(art) = &built.png {
            failures.extend(check_file(
                &dir.join(format!("{name}.label.png")),
                art,
                update,
            ));
        }

        let path = dir.join(format!("{name}.png"));
        if update {
            std::fs::write(&path, &got).unwrap();
            println!("{name}: wrote {} bytes", got.len());
            continue;
        }
        let want = match std::fs::read(&path) {
            Ok(w) => w,
            Err(e) => {
                failures.push(format!(
                    "{}: {e} (UPDATE_GOLDEN=1 makes it)",
                    path.display()
                ));
                continue;
            }
        };
        if want == got {
            println!("{name}: identical ({} bytes)", got.len());
            continue;
        }
        let (gw, gh, g) = decode(&got);
        let (ww, wh, w) = decode(&want);
        assert_eq!((gw, gh), (SIZE, SIZE));
        if (ww, wh) != (gw, gh) {
            failures.push(format!("{name}: golden is {ww}x{wh}"));
            continue;
        }
        let differing = g.iter().zip(&w).filter(|(a, b)| a != b).count();
        let max = g
            .iter()
            .zip(&w)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        let out = diff_dir();
        common::write_png(&out.join(format!("{name}-got.png")), gw, gh, &g);
        common::write_png(&out.join(format!("{name}-want.png")), ww, wh, &w);
        let diff: Vec<u8> = g
            .chunks_exact(4)
            .zip(w.chunks_exact(4))
            .flat_map(|(a, b)| {
                let d = |i: usize| a[i].abs_diff(b[i]).saturating_mul(8);
                [d(0).max(d(3)), d(1).max(d(3)), d(2).max(d(3)), 255]
            })
            .collect();
        common::write_png(&out.join(format!("{name}-diff.png")), gw, gh, &diff);
        failures.push(if differing == 0 {
            format!("{name}: pixels identical but the PNG bytes differ (encoder settings changed?)")
        } else {
            format!(
                "{name}: {differing} of {} bytes differ, max {max} (images in {})",
                g.len(),
                out.display()
            )
        });
    }
    assert!(
        failures.is_empty(),
        "gate 3:\n{}\nIf the change is intended: UPDATE_GOLDEN=1 cargo test -p cart-render --test golden, \
         then commit the goldens on their own (.claude/rules/testing.md).",
        failures.join("\n")
    );
}
