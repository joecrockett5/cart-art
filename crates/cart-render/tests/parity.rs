//! Gate 1 (.claude/rules/renderer.md): at device scale with device templates the port is pixel-identical to
//! slot-mini itself, built natively from the submodule. Every row of the fixture table is rendered by both and
//! compared byte for byte, RGB under alpha 0 included: the face, the shell and mould chosen, the clear stack
//! (interior, board, flattened), `bare_face`, `text_label`, and the label decode and cover.

mod common;

use std::path::{Path, PathBuf};

use cart_render::face::{self, CartFace};
use cart_render::geom::Mould;
use cart_render::label;
use cart_render::layers;
use cart_render::shell::{Finish, Outline, ShellFinish, System};
use cart_render::templates;
use common::fixtures::{self, Built, Fixture, Label};

use slot_mini_gfx::canvas::Sprite;
use slot_mini_store::{Cart, Platform};

/// Where diff images go when a row fails.
fn diff_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/parity-diff")
}

/// A unique ROM path per fixture: slot-mini's `header_index` caches by path for the whole process.
fn rom_path(f: &Fixture, built: &Built) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("cart-render-parity-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{}.rom", f.name));
    match f.rom {
        fixtures::Rom::Missing => {
            let _ = std::fs::remove_file(&path);
        }
        _ => std::fs::write(&path, &built.rom).unwrap(),
    }
    path
}

fn platform(s: System) -> Platform {
    match s {
        System::Gba => Platform::Gba,
        System::Gb => Platform::Gb,
        System::Gbc => Platform::Gbc,
    }
}

fn slot_choice(c: cart_render::shell::ShellChoice) -> slot_mini_store::ShellChoice {
    slot_mini_store::ShellChoice {
        outline: match c.outline {
            Outline::Auto => slot_mini_store::Outline::Auto,
            Outline::Notched => slot_mini_store::Outline::Notched,
            Outline::Rounded => slot_mini_store::Outline::Rounded,
        },
        colour: c.colour,
        finish: match c.finish {
            ShellFinish::Solid => slot_mini_store::ShellFinish::Solid,
            ShellFinish::Clear => slot_mini_store::ShellFinish::Clear,
            ShellFinish::Glitter => slot_mini_store::ShellFinish::Glitter,
        },
    }
}

fn cart(f: &Fixture, rom: PathBuf) -> Cart {
    Cart {
        platform: platform(f.system),
        stem: f.stem.to_string(),
        rom,
        label: None,
        title: String::new(),
        code: f.code.to_string(),
        shell: f.choice.map(slot_choice),
    }
}

fn mould_of(shell: Option<slot_mini_ui::GbShell>) -> Mould {
    match shell {
        None => Mould::Gba,
        Some(slot_mini_ui::GbShell::Notched) => Mould::Notched,
        Some(slot_mini_ui::GbShell::Rounded) => Mould::Rounded,
    }
}

fn finish_of(f: slot_mini_ui::Finish) -> Finish {
    match f {
        slot_mini_ui::Finish::Solid => Finish::Solid,
        slot_mini_ui::Finish::Translucent => Finish::Translucent,
        slot_mini_ui::Finish::Glitter => Finish::Glitter,
    }
}

/// Compare two images; on a mismatch, describe it and write both to `target/parity-diff/`.
fn same(what: &str, port: (&[u8], u32, u32), slot: (&[u8], u32, u32), failures: &mut Vec<String>) {
    if port.1 != slot.1 || port.2 != slot.2 {
        failures.push(format!(
            "{what}: size {}x{} vs slot-mini {}x{}",
            port.1, port.2, slot.1, slot.2
        ));
        return;
    }
    if port.0 == slot.0 {
        return;
    }
    let diffs: Vec<usize> = (0..port.0.len().min(slot.0.len()))
        .filter(|&i| port.0[i] != slot.0[i])
        .collect();
    let max = diffs
        .iter()
        .map(|&i| port.0[i].abs_diff(slot.0[i]))
        .max()
        .unwrap_or(0);
    let first = diffs.first().copied().unwrap_or(0);
    failures.push(format!(
        "{what}: {} of {} bytes differ (lengths {} / {}), max |Δ| {max}, first at byte {first} \
         (pixel {}, channel {})",
        diffs.len(),
        slot.0.len(),
        port.0.len(),
        slot.0.len(),
        first / 4,
        first % 4
    ));
    if port.0.len() == slot.0.len() && port.0.len() as u32 == port.1 * port.2 * 4 {
        let name = what.replace([' ', '/'], "_");
        common::write_png(
            &diff_dir().join(format!("{name}-port.png")),
            port.1,
            port.2,
            port.0,
        );
        common::write_png(
            &diff_dir().join(format!("{name}-slot.png")),
            slot.1,
            slot.2,
            slot.0,
        );
    }
}

fn face_tuple(f: &CartFace) -> (&[u8], u32, u32) {
    (&f.rgba, f.w, f.h)
}

fn slot_tuple(f: &slot_mini_ui::CartFace) -> (&[u8], u32, u32) {
    (&f.rgba, f.w, f.h)
}

/// slot-mini's flattened clear stack: studio_ui.rs `tilted` before its resize and tilt.
fn slot_flat(cart: &Cart, face: &slot_mini_ui::CartFace) -> Vec<u8> {
    let mut flat = Sprite::new(face.w, face.h);
    if slot_mini_ui::shows_interior(cart) {
        for layer in [
            slot_mini_ui::cart_interior(cart),
            slot_mini_ui::cart_backing(slot_mini_ui::gb_shell_of(cart)),
        ] {
            let s = Sprite::from_rgba(layer.w, layer.h, &layer.rgba).resized(face.w, face.h);
            flat.draw_over(&s, 0, 0);
        }
    }
    flat.draw_over(&Sprite::from_rgba(face.w, face.h, &face.rgba), 0, 0);
    flat.to_rgba()
}

fn check(f: &Fixture, failures: &mut Vec<String>) {
    let built = f.build();
    let cart = cart(f, rom_path(f, &built));
    let spec = f.spec(&built);
    let set = templates::device();
    let name = f.name;

    // The shape and the shell.
    let mould = spec.mould();
    let slot_mould = mould_of(slot_mini_ui::gb_shell_of(&cart));
    if mould != slot_mould {
        failures.push(format!(
            "{name}: mould {mould:?} vs slot-mini {slot_mould:?}"
        ));
    }
    let shell = spec.shell();
    let slot_shell = slot_mini_ui::shell_for(&cart);
    if shell.colour != slot_shell.colour || shell.finish != finish_of(slot_shell.finish) {
        failures.push(format!(
            "{name}: shell {shell:?} vs slot-mini {:?} {:?}",
            slot_shell.colour, slot_shell.finish
        ));
    }

    // The face.
    let face = spec.face(set);
    let slot_face = match f.label {
        Label::Bare => slot_mini_ui::bare_face(&cart),
        _ => {
            let (lw, lh) = slot_mini_ui::label_size(&cart);
            let art = built
                .png
                .as_deref()
                .and_then(|png| slot_mini_ui::cover_bytes(png, lw, lh));
            slot_mini_ui::cart_face_with(&cart, art)
        }
    };
    same(
        &format!("{name} face"),
        face_tuple(&face),
        slot_tuple(&slot_face),
        failures,
    );

    // The bare face, for every row.
    let bare = face::bare_face(set, mould, &shell);
    same(
        &format!("{name} bare_face"),
        face_tuple(&bare),
        slot_tuple(&slot_mini_ui::bare_face(&cart)),
        failures,
    );

    // The clear stack: interior, board and the flattened face (gated whatever the finish).
    same(
        &format!("{name} cart_interior"),
        face_tuple(&layers::cart_interior(set, mould, shell.colour)),
        slot_tuple(&slot_mini_ui::cart_interior(&cart)),
        failures,
    );
    same(
        &format!("{name} cart_backing"),
        face_tuple(&layers::cart_backing(set, mould)),
        slot_tuple(&slot_mini_ui::cart_backing(slot_mini_ui::gb_shell_of(
            &cart,
        ))),
        failures,
    );
    let flat = layers::flatten(set, mould, &shell, &face).to_rgba();
    same(
        &format!("{name} flattened"),
        (&flat, face.w, face.h),
        (&slot_flat(&cart, &slot_face), slot_face.w, slot_face.h),
        failures,
    );
    // The thumbnail is the flattened stack for a clear cart and the face itself for a solid one.
    let thumb = cart_render::thumbnail(&spec);
    let want = if layers::shows_interior(&shell) {
        flat
    } else {
        face.rgba.clone()
    };
    same(
        &format!("{name} thumbnail"),
        face_tuple(&thumb),
        (&want, face.w, face.h),
        failures,
    );

    // The text label in the colours the row asks for, and in its own.
    let title = slot_mini_ui::label_text(&cart);
    let own = slot_mini_ui::label_colour(&title);
    if face::label_colour(&face::clean_label(f.stem)) != own {
        failures.push(format!("{name}: label colour differs"));
    }
    let (lw, lh) = slot_mini_ui::label_size(&cart);
    for colour in std::iter::once(&own).chain(f.text_colours) {
        same(
            &format!("{name} text_label {colour:02x?}"),
            (&face::text_label(mould, 1, f.stem, *colour), lw, lh),
            (&slot_mini_ui::text_label(&cart, *colour), lw, lh),
            failures,
        );
    }

    // The label decode and cover.
    if let Some(png) = &built.png {
        let ours = label::decode_png_bytes(png);
        let theirs = slot_mini_ui::decode_png_bytes(png);
        // Only the garbage row should fall back to the text label.
        if ours.is_some() == matches!(f.label, Label::Garbage) {
            failures.push(format!("{name}: decodes: {}", ours.is_some()));
        }
        if ours != theirs {
            failures.push(format!(
                "{name}: decode_png_bytes {:?} vs slot-mini {:?}",
                ours.as_ref().map(|d| (d.1, d.2, d.0.len())),
                theirs.as_ref().map(|d| (d.1, d.2, d.0.len()))
            ));
        }
        for (w, h) in [
            (lw, lh),
            (264, 136),
            (223, 199),
            (97, 31),
            (1, 1),
            (600, 640),
        ] {
            let ours = label::cover_bytes(png, w, h);
            let theirs = slot_mini_ui::cover_bytes(png, w, h);
            if ours != theirs {
                failures.push(format!("{name}: cover_bytes {w}x{h} differs"));
            }
            if let Some((src, sw, sh)) = &theirs
                .as_ref()
                .and(ours.as_ref())
                .and(label::decode_png_bytes(png))
            {
                if label::cover_rgba(src, *sw, *sh, w, h) != ours {
                    failures.push(format!(
                        "{name}: cover_rgba {w}x{h} differs from cover_bytes"
                    ));
                }
            }
        }
    }
}

#[test]
fn the_port_is_pixel_identical_to_slot_mini_at_device_scale() {
    let rows = fixtures::all();
    let mut failures = Vec::new();
    for f in &rows {
        check(f, &mut failures);
    }
    println!(
        "gate 1: {} fixtures, {} failures",
        rows.len(),
        failures.len()
    );
    assert!(
        failures.is_empty(),
        "gate 1 failures:\n{}",
        failures.join("\n")
    );
}

#[test]
fn the_fixture_table_covers_the_list() {
    let rows = fixtures::all();
    assert!(rows.len() >= 45, "only {} fixtures", rows.len());
    let mut names: Vec<_> = rows.iter().map(|f| f.name).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), rows.len(), "fixture names must be unique");
    // Every system, shape and finish appears.
    for system in [System::Gba, System::Gb, System::Gbc] {
        assert!(rows.iter().any(|f| f.system == system));
    }
    for finish in [Finish::Solid, Finish::Translucent, Finish::Glitter] {
        for mould in [Mould::Gba, Mould::Notched, Mould::Rounded] {
            assert!(
                rows.iter().any(|f| {
                    let b = f.build();
                    let s = f.spec(&b);
                    s.mould() == mould && s.shell().finish == finish
                }),
                "no fixture for {mould:?} {finish:?}"
            );
        }
    }
}
