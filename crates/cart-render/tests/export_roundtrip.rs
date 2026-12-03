//! The `Labels/` export is accepted by slot-mini (brief §5.5, §8), checked with slot-mini's own code built natively
//! from the submodule. The fixtures in `tests/fixtures/labels-export/` are written by the TypeScript round trip
//! (web/src/export/roundtrip.test.ts, `UPDATE_FIXTURES=1`), which proves the zip re-imports into the same carts:
//!
//! - `card_system_cart_shell.txt`, `card_cart_shell.txt`: the synthetic card's two shell files before export;
//! - `edits.txt`: the shell edits the exporter applied, in its order;
//! - `cart_shell.txt`: the exported `Labels/cart_shell.txt`;
//! - `expected.txt`: the carts of the card after the zip is merged, as the app re-imports them.
//!
//! The label files in the zip are the stored bytes, passed through unchanged (asserted on the TS side). Stored
//! bytes are either the card's own file or made by this crate: `bake::bake_label` (upload and re-crop, the WASM
//! `bakeLabel`) or `house_label::real_label` / `logo_label` (online, the WASM `labelFromArt`). So here every label
//! file on the card is made by those functions, and slot-mini must load and draw each one.
//!
//! slot-mini functions used, at 57fa101:
//! - `cart_shell::layered`  crates/slot-mini-store/src/cart_shell.rs:90 (`key` :79, `choices` :83)
//! - `cart_shell::write_choice`  crates/slot-mini-store/src/cart_shell.rs:118 (through `set_line` :105)
//! - `scan`  crates/slot-mini-store/src/scan.rs:66 (`scan_of` :74: shells :76-79, :100; label pairing :92-94)
//! - `label_cache::label_art`  crates/slot-mini/src/label_cache.rs:74 (decodes and covers the file with
//!   `slot_mini_ui::cover`, crates/slot-mini-ui/src/art.rs:8)
//! - `cover_bytes`  crates/slot-mini-ui/src/art.rs:13 (`decode_png_bytes` :70)
//! - `cart_face_with`  crates/slot-mini-ui/src/cart.rs:304 (`label_size` :288, `label_rect` :129, `gb_shell_of`
//!   :115); the device draws a cart as `cart_face_with(&cart, label_art(root, &cart))`,
//!   crates/slot-mini/src/faces.rs:257.

mod common;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use cart_render::bake::{self, Crop};
use cart_render::house_label;
use cart_render::shell::System;
use common::Alpha;

use slot_mini_store::cart_shell::{self, ShellChoice};
use slot_mini_store::{Cart, Platform};

fn fixture(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/labels-export")
        .join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| {
        panic!(
            "{}: {e} (run `UPDATE_FIXTURES=1 npm test -- web/src/export/roundtrip.test.ts`)",
            path.display()
        )
    })
}

/// Non-comment lines of a tab-separated fixture.
fn rows_of(name: &str) -> Vec<Vec<String>> {
    fixture(name)
        .lines()
        .filter(|l| !l.starts_with('#') && !l.is_empty())
        .map(|l| l.split('\t').map(str::to_string).collect())
        .collect()
}

/// One cart of `expected.txt`.
struct Row {
    platform: Platform,
    system: System,
    /// ROM file name in `Roms/<SYS>/`.
    rom: String,
    /// Label file name in `Labels/<SYS>/`.
    label: Option<String>,
    /// `cart_shell.txt` value of the choice slot-mini should read.
    shell: Option<String>,
}

impl Row {
    fn stem(&self) -> &str {
        Path::new(&self.rom).file_stem().unwrap().to_str().unwrap()
    }
}

fn dash(s: &str) -> Option<String> {
    (s != "-").then(|| s.to_string())
}

fn expected() -> Vec<Row> {
    let rows: Vec<Row> = rows_of("expected.txt")
        .into_iter()
        .map(|f| {
            assert_eq!(f.len(), 4, "expected.txt: {f:?}");
            let (platform, system) = match f[0].as_str() {
                "GBA" => (Platform::Gba, System::Gba),
                "GB" => (Platform::Gb, System::Gb),
                "GBC" => (Platform::Gbc, System::Gbc),
                s => panic!("expected.txt: unknown system {s}"),
            };
            Row {
                platform,
                system,
                rom: f[1].clone(),
                label: dash(&f[2]),
                shell: dash(&f[3]),
            }
        })
        .collect();
    assert!(!rows.is_empty(), "expected.txt lists no carts");
    rows
}

/// A fresh, empty directory for one test.
fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("export-roundtrip-{}", std::process::id()))
        .join(name);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(path: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

fn rom_for(system: System) -> Vec<u8> {
    match system {
        System::Gba => common::gba_rom("SYNTHETIC", b"ZZZE"),
        System::Gb => common::gb_rom("SYNTHETIC", b"", 0x00, 1),
        System::Gbc => common::gb_rom("SYNTHETIC", b"", 0x80, 1),
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Labels as the app makes them.

/// The ways the app makes a label file's bytes (besides passing the card's own file through).
#[derive(Copy, Clone, Debug)]
enum Maker {
    /// An upload or re-crop at the default crop (`bakeLabel`).
    Bake,
    /// An upload or re-crop zoomed and moved off centre (`bakeLabel`).
    BakeCropped,
    /// An online scan (`labelFromArt` `{kind:"real"}`).
    Real,
    /// An online wheel logo (`labelFromArt` `{kind:"logo"}`).
    Logo,
}

const MAKERS: [Maker; 4] = [Maker::Bake, Maker::BakeCropped, Maker::Real, Maker::Logo];

fn make_label(maker: Maker, system: System, stem: &str) -> Vec<u8> {
    let made = match maker {
        Maker::Bake => bake::bake_label(
            &common::synth_png(640, 480, Alpha::Disc),
            system,
            Crop::default(),
        )
        .ok(),
        Maker::BakeCropped => bake::bake_label(
            &common::synth_png(300, 500, Alpha::Opaque),
            system,
            Crop {
                zoom: 1.7,
                cx: 0.3,
                cy: 0.65,
            },
        )
        .ok(),
        Maker::Real => house_label::real_label(&common::synth_png(500, 280, Alpha::Opaque), system),
        Maker::Logo => house_label::logo_label(
            &common::synth_png(400, 160, Alpha::Disc),
            None,
            stem,
            system,
        ),
    };
    made.unwrap_or_else(|| panic!("{maker:?} made no {system:?} label"))
}

/// slot-mini draws `art` (straight RGBA at `label_size`) into the cart's label well: every pixel of the well is
/// the label's (baked labels are opaque, so `paste_label` copies them), and it differs from the text-label face.
fn assert_drawn(cart: &Cart, art: Vec<u8>, what: &str) {
    let (lw, lh) = slot_mini_ui::label_size(cart);
    assert_eq!(art.len(), (lw * lh * 4) as usize, "{what}: label size");
    let face = slot_mini_ui::cart_face_with(cart, Some(art.clone()));
    let text = slot_mini_ui::cart_face_with(cart, None);
    let (fx, fy, fw, fh) = slot_mini_ui::label_rect(slot_mini_ui::gb_shell_of(cart));
    let px = |f: f32, n: u32| (f * n as f32).round() as u32;
    let (lx, ly) = (px(fx, face.w), px(fy, face.h));
    assert_eq!(
        (px(fw, face.w), px(fh, face.h)),
        (lw, lh),
        "{what}: label rect"
    );
    let mut differs = 0;
    for y in 0..lh {
        for x in 0..lw {
            let s = ((y * lw + x) * 4) as usize;
            let d = (((y + ly) * face.w + x + lx) * 4) as usize;
            assert_eq!(
                art[s + 3],
                255,
                "{what}: label pixel ({x}, {y}) is not opaque"
            );
            assert_eq!(
                face.rgba[d..d + 3],
                art[s..s + 3],
                "{what}: face pixel ({}, {}) is not the label's",
                x + lx,
                y + ly
            );
            if face.rgba[d..d + 3] != text.rgba[d..d + 3] {
                differs += 1;
            }
        }
    }
    assert!(
        differs * 2 > lw * lh,
        "{what}: only {differs} of {} well pixels differ from the text label",
        lw * lh
    );
}

// ---------------------------------------------------------------------------------------------------------------
// Tests.

/// (a) slot-mini's parser reads the exported `cart_shell.txt`, over the card's system file, as the carts the app
/// re-imported.
#[test]
fn layered_reads_the_exported_cart_shell_as_the_reimported_carts() {
    let system = fixture("card_system_cart_shell.txt");
    let user = fixture("cart_shell.txt");
    let shells = cart_shell::layered(&system, &user);
    let rows = expected();
    let mut keys = BTreeSet::new();
    for row in &rows {
        let key = cart_shell::key(row.stem());
        let got = shells.get(&key).map(ShellChoice::to_value);
        assert_eq!(got, row.shell, "{}/{}", row.platform.dir_name(), row.rom);
        if row.shell.is_some() {
            keys.insert(key);
        }
    }
    // Nothing else: no stray choice for a key that has no cart.
    let mut all: Vec<&String> = shells.keys().collect();
    all.sort();
    assert_eq!(all, keys.iter().collect::<Vec<_>>());
    // Every line the exporter wrote for a cart is one slot-mini can read: a choice or `auto`.
    for (raw, value) in slot_mini_store::ini::parse(&user) {
        if rows
            .iter()
            .any(|r| cart_shell::key(r.stem()) == cart_shell::key(&raw))
        {
            assert!(
                value == "auto" || ShellChoice::parse(&value).is_some(),
                "{raw} = {value}"
            );
        }
    }
}

/// (a) The exported `cart_shell.txt` is exactly what slot-mini's own `write_choice` writes when the same edits
/// are made on the device, over the same card.
#[test]
fn write_choice_over_the_card_gives_the_exported_cart_shell() {
    let root = scratch("write_choice");
    write(
        &root.join(slot_mini_store::CART_SHELL_FILE),
        fixture("card_system_cart_shell.txt").as_bytes(),
    );
    write(
        &root.join(slot_mini_store::LABELS_SHELL_FILE),
        fixture("card_cart_shell.txt").as_bytes(),
    );
    let edits = rows_of("edits.txt");
    assert!(!edits.is_empty(), "edits.txt lists no edits");
    for e in &edits {
        assert_eq!(e.len(), 2, "edits.txt: {e:?}");
        let choice = match e[1].as_str() {
            "default" => None,
            v => Some(ShellChoice::parse(v).unwrap_or_else(|| panic!("edits.txt: bad choice {v}"))),
        };
        cart_shell::write_choice(&root, &e[0], choice.as_ref()).unwrap();
    }
    let written = std::fs::read_to_string(root.join(slot_mini_store::LABELS_SHELL_FILE)).unwrap();
    assert_eq!(written, fixture("cart_shell.txt"));
}

/// (b) Every way the app makes a label file gives a PNG slot-mini decodes, covers and draws, for every system.
#[test]
fn slot_mini_draws_every_kind_of_baked_label() {
    let dir = scratch("draw");
    for (system, platform) in [
        (System::Gba, Platform::Gba),
        (System::Gb, Platform::Gb),
        (System::Gbc, Platform::Gbc),
    ] {
        let rom = dir.join(format!("{}.rom", platform.dir_name()));
        write(&rom, &rom_for(system));
        let cart = Cart {
            platform,
            stem: "Synthetic".to_string(),
            rom,
            label: None,
            title: String::new(),
            code: String::new(),
            shell: None,
        };
        let (lw, lh) = slot_mini_ui::label_size(&cart);
        for maker in MAKERS {
            let what = format!("{system:?} {maker:?}");
            let png = make_label(maker, system, &cart.stem);
            let art = slot_mini_ui::cover_bytes(&png, lw, lh)
                .unwrap_or_else(|| panic!("{what}: slot-mini cannot decode the label"));
            assert_drawn(&cart, art, &what);
        }
    }
}

/// (a) + (b) The card after the merge, through slot-mini's scanner: every cart pairs with the label file the
/// export wrote (NFD names, another case), has the shell the app re-imported, and its label is drawn by the
/// device's own path (`label_art`, then `cart_face_with`).
#[test]
fn slot_mini_scans_the_merged_card_and_draws_its_labels() {
    let root = scratch("scan");
    write(
        &root.join(slot_mini_store::CART_SHELL_FILE),
        fixture("card_system_cart_shell.txt").as_bytes(),
    );
    write(
        &root.join(slot_mini_store::LABELS_SHELL_FILE),
        fixture("cart_shell.txt").as_bytes(),
    );
    let rows = expected();
    for (i, row) in rows.iter().enumerate() {
        let sys = row.platform.dir_name();
        write(
            &root.join("Roms").join(sys).join(&row.rom),
            &rom_for(row.system),
        );
        if let Some(label) = &row.label {
            let png = make_label(MAKERS[i % MAKERS.len()], row.system, row.stem());
            write(&root.join("Labels").join(sys).join(label), &png);
        }
    }

    let carts = slot_mini_store::scan(&root).unwrap();
    assert_eq!(carts.len(), rows.len(), "slot-mini found other carts");
    let mut labelled = 0;
    for (i, row) in rows.iter().enumerate() {
        let what = format!("{}/{}", row.platform.dir_name(), row.rom);
        let cart = carts
            .iter()
            .find(|c| c.platform == row.platform && c.rom.file_name().unwrap() == row.rom.as_str())
            .unwrap_or_else(|| panic!("{what}: slot-mini did not list it"));
        assert_eq!(cart.shell.map(|c| c.to_value()), row.shell, "{what}: shell");
        let label = cart
            .label
            .as_ref()
            .map(|p| p.file_name().unwrap().to_str().unwrap().to_string());
        assert_eq!(label, row.label, "{what}: label file");
        if row.label.is_some() {
            let art = slot_mini::label_cache::label_art(&root, cart)
                .unwrap_or_else(|| panic!("{what}: slot-mini did not load its label"));
            assert_drawn(
                cart,
                art,
                &format!("{what} ({:?})", MAKERS[i % MAKERS.len()]),
            );
            labelled += 1;
        }
    }
    assert!(labelled > 0, "expected.txt has no labelled carts");
}
