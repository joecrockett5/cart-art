//! The parity fixture table (docs/research/01-renderer-map.md §7.3). Gate 1 renders every row with slot-mini
//! and the port; gate 2 renders every row at both scales. Add a row rather than a new test.

use cart_render::face::LabelArt;
use cart_render::shell::{Outline, ShellChoice, ShellFinish, System};
use cart_render::CartSpec;

use super::{
    choice, gb_rom, gba_rom, png_grey_alpha, png_indexed, png_rgba, synth_png, synth_rgba, Alpha,
};

/// The ROM a fixture's cart is made from.
#[derive(Clone, Debug)]
pub enum Rom {
    Gba {
        title: &'static str,
        code: &'static [u8],
    },
    Gb {
        title: &'static str,
        code: &'static [u8],
        cgb: u8,
        dest: u8,
    },
    /// No readable ROM: slot-mini gets a path that does not exist, the port an empty header.
    Missing,
}

impl Rom {
    pub fn bytes(&self) -> Vec<u8> {
        match self {
            Rom::Gba { title, code } => gba_rom(title, code),
            Rom::Gb {
                title,
                code,
                cgb,
                dest,
            } => gb_rom(title, code, *cgb, *dest),
            Rom::Missing => Vec::new(),
        }
    }
}

/// What goes in a fixture's label well.
#[derive(Clone, Debug)]
pub enum Label {
    /// The generated text label.
    Text,
    /// No label (`bare_face`).
    Bare,
    /// A synthetic RGBA PNG.
    Synth(u32, u32, Alpha),
    GreyAlpha(u32, u32),
    Indexed(u32, u32),
    /// A synthetic RGBA PNG with an `eXIf` orientation.
    Oriented(u32, u32, u16),
    /// Bytes that are not an image.
    Garbage,
}

impl Label {
    pub fn png(&self) -> Option<Vec<u8>> {
        Some(match *self {
            Label::Text | Label::Bare => return None,
            Label::Synth(w, h, a) => synth_png(w, h, a),
            Label::GreyAlpha(w, h) => png_grey_alpha(w, h),
            Label::Indexed(w, h) => png_indexed(w, h),
            Label::Oriented(w, h, o) => png_rgba(w, h, &synth_rgba(w, h, Alpha::Opaque), Some(o)),
            Label::Garbage => b"\x89PNG\r\n\x1a\nnot really".to_vec(),
        })
    }
}

/// One row of the table.
#[derive(Clone, Debug)]
pub struct Fixture {
    pub name: &'static str,
    pub system: System,
    pub stem: &'static str,
    pub rom: Rom,
    /// slot-mini's `Cart.code` when the scanner already knew it (GBA only); the port reads the header.
    pub code: &'static str,
    pub choice: Option<ShellChoice>,
    pub label: Label,
    /// Extra `text_label` colours to gate for this row.
    pub text_colours: &'static [[u8; 3]],
}

/// A fixture's inputs, built once.
pub struct Built {
    pub rom: Vec<u8>,
    pub png: Option<Vec<u8>>,
}

impl Fixture {
    pub fn build(&self) -> Built {
        Built {
            rom: self.rom.bytes(),
            png: self.label.png(),
        }
    }

    /// The port's spec for this row. `header` is the first ≤ 0x150 bytes, as the web app sends.
    pub fn spec<'a>(&self, built: &'a Built) -> CartSpec<'a> {
        let label = match (&self.label, &built.png) {
            (Label::Bare, _) => LabelArt::None,
            (_, Some(png)) => LabelArt::Png(png),
            _ => LabelArt::Text,
        };
        CartSpec {
            system: self.system,
            stem: self.stem,
            header: super::header_of(&built.rom),
            shell: self.choice,
            label,
        }
    }
}

const BLUE: u32 = 0x2060c0;
const DMG: u8 = 0x00;
const DUAL: u8 = 0x80;
const COLOUR_ONLY: u8 = 0xc0;

fn row(name: &'static str, system: System, stem: &'static str, rom: Rom) -> Fixture {
    Fixture {
        name,
        system,
        stem,
        rom,
        code: "",
        choice: None,
        label: Label::Text,
        text_colours: &[],
    }
}

impl Fixture {
    fn choose(mut self, outline: Outline, colour: u32, finish: ShellFinish) -> Fixture {
        self.choice = choice(outline, colour, finish);
        self
    }

    fn label(mut self, label: Label) -> Fixture {
        self.label = label;
        self
    }

    fn code(mut self, code: &'static str) -> Fixture {
        self.code = code;
        self
    }

    fn colours(mut self, colours: &'static [[u8; 3]]) -> Fixture {
        self.text_colours = colours;
        self
    }
}

fn gba(title: &'static str, code: &'static [u8]) -> Rom {
    Rom::Gba { title, code }
}

fn gb(title: &'static str, code: &'static [u8], cgb: u8) -> Rom {
    Rom::Gb {
        title,
        code,
        cgb,
        dest: 1,
    }
}

fn gb_japan(title: &'static str, code: &'static [u8], cgb: u8) -> Rom {
    Rom::Gb {
        title,
        code,
        cgb,
        dest: 0,
    }
}

/// Every row; names are unique.
pub fn all() -> Vec<Fixture> {
    use Outline::{Auto, Notched, Rounded};
    use ShellFinish::{Clear, Glitter, Solid};
    use System::{Gb as GB, Gba as GBA, Gbc as GBC};

    let gba_rom = || gba("SYNTHETIC", b"ZZZE");
    let dmg = || gb("SYNTH DMG", b"", DMG);
    let colour = || gb("SYNTH CGB", b"", COLOUR_ONLY);
    vec![
        // Systems × shapes × finishes (1-8).
        row("gba_solid_choice", GBA, "Synthetic Game (USA)", gba_rom()).choose(Auto, BLUE, Solid),
        row("gba_clear_choice", GBA, "Synthetic Game (USA)", gba_rom()).choose(Auto, BLUE, Clear),
        row("gba_glitter_choice", GBA, "Synthetic Game (USA)", gba_rom())
            .choose(Auto, 0x8a2be2, Glitter),
        row("gb_notched_solid", GB, "Synthetic Pak", dmg()).choose(Notched, 0xc0282c, Solid),
        row("gb_notched_clear", GB, "Synthetic Pak", dmg()).choose(Notched, 0x1f9fb6, Clear),
        row("gb_notched_glitter", GB, "Synthetic Pak", dmg()).choose(Notched, 0x86b9bf, Glitter),
        row("gbc_rounded_solid", GBC, "Synthetic Colour", colour())
            .choose(Rounded, 0xe9a826, Solid),
        row("gbc_rounded_clear", GBC, "Synthetic Colour", colour())
            .choose(Rounded, 0xec94b4, Clear),
        row("gbc_rounded_glitter", GBC, "Synthetic Colour", colour())
            .choose(Rounded, 0x2f8f4e, Glitter),
        row("gb_rounded_override", GB, "Synthetic Pak", dmg()).choose(Rounded, 0x9a978f, Solid),
        row(
            "gbc_notched_override_clear",
            GBC,
            "Synthetic Colour",
            colour(),
        )
        .choose(Notched, 0x7c7a8a, Clear),
        row("gb_auto_colour", GB, "Synthetic Pak", dmg()).choose(Auto, 0x63b044, Solid),
        row("gbc_auto_colour", GBC, "Synthetic Colour", colour()).choose(Auto, 0xd85224, Clear),
        // Header defaults (9-25).
        row("gba_default", GBA, "Unknown Game", gba("UNKNOWN", b"ZZZZ")),
        row("gba_axv_code", GBA, "Red Plastic", gba("RED", b"AXVE")).code("AXVE"),
        row("gba_axv_rom", GBA, "Red Plastic", gba("RED", b"AXVE")),
        row("gba_bpr", GBA, "Solid Orange", gba("ORANGE", b"BPRE")),
        row("gba_family_m", GBA, "Family M", gba("FAMILY", b"MZZE")),
        row("gba_u3i_clear", GBA, "Clear Code", gba("CLEAR", b"U3IJ")),
        row("gba_kyge_yoshi", GBA, "Four Key", gba("FOUR", b"KYGE")),
        row("gba_rzw", GBA, "Three Key", gba("THREE", b"RZWE")),
        row("gba_rzwj", GBA, "Four Beats Three", gba("FOUR", b"RZWJ")),
        row(
            "gba_bad_code",
            GBA,
            "Bad Code",
            gba("BAD", &[0xff, 0xfe, 0x41, 0x42]),
        ),
        row("gba_empty_code", GBA, "No Code", gba("NONE", b"")),
        row("gb_dmg", GB, "Plain Pak", gb("PLAIN", b"", DMG)),
        row("gb_dual", GB, "Dual Pak", gb("DUAL", b"", DUAL)),
        row(
            "gbc_colour_only",
            GBC,
            "Colour Pak",
            gb("COLOUR", b"", COLOUR_ONLY),
        ),
        row(
            "gbc_crystal_glitter",
            GBC,
            "Glitter Pak",
            gb("GLITTER", b"BYTE", COLOUR_ONLY),
        ),
        row(
            "gbc_kirby_clear",
            GBC,
            "Pink Pak",
            gb("PINK", b"KTNE", DUAL),
        ),
        row(
            "gbc_aauj_dual",
            GBC,
            "Dual Key",
            gb("DUALKEY", b"AAUJ", DUAL),
        ),
        row(
            "gb_red_overseas",
            GB,
            "Overseas Red",
            gb("POKEMON RED", b"", DMG),
        ),
        row(
            "gb_red_japan",
            GB,
            "Japan Red",
            gb_japan("POKEMON RED", b"", DMG),
        ),
        row(
            "gbc_lower_code",
            GBC,
            "Lower Code",
            gb("LOWER", b"byTE", COLOUR_ONLY),
        ),
        row(
            "gbc_nonascii_code",
            GBC,
            "Odd Code",
            gb("ODD", &[b'B', 0xd9, b'T', b'E'], COLOUR_ONLY),
        ),
        row("gb_norom_gbcfolder", GBC, "Missing Pak", Rom::Missing),
        row("gba_norom", GBA, "Missing Cart", Rom::Missing),
        // Labels (26-32).
        row("label_exact_opaque", GBA, "Label", gba_rom()).label(Label::Synth(
            264,
            136,
            Alpha::Opaque,
        )),
        row("label_wide_opaque", GBA, "Label", gba_rom()).label(Label::Synth(
            800,
            300,
            Alpha::Opaque,
        )),
        row("label_tall_alpha", GBA, "Label", gba_rom())
            .choose(Auto, 0x86b9bf, Glitter)
            .label(Label::Synth(300, 700, Alpha::Disc)),
        row("label_grey_alpha", GB, "Label", dmg()).label(Label::GreyAlpha(240, 200)),
        row("label_indexed_trns", GBC, "Label", colour()).label(Label::Indexed(250, 210)),
        row("label_exif_6", GBA, "Label", gba_rom()).label(Label::Oriented(140, 270, 6)),
        row("label_gb_exact", GB, "Label", dmg()).label(Label::Synth(223, 199, Alpha::Opaque)),
        row("label_gbc_clear", GBC, "Label", colour())
            .choose(Rounded, 0xec94b4, Clear)
            .label(Label::Synth(400, 360, Alpha::Disc)),
        row("label_undecodable", GBA, "Broken Art", gba_rom()).label(Label::Garbage),
        // Text labels (33-40).
        row("text_short_gba", GBA, "A", gba_rom()),
        row("text_short_gb", GB, "A", dmg()),
        row("text_brackets", GB, "Tetris (World)", dmg()),
        row(
            "text_dash_wrap",
            GBA,
            "Pokemon - Ruby Version (USA)",
            gba_rom(),
        ),
        row(
            "gba_long_title",
            GBA,
            "The Legend of a Very Long Synthetic Title With Many Words (Europe) (En,Fr,De)",
            gba_rom(),
        ),
        row(
            "gba_one_long_word",
            GB,
            "Supercalifragilisticexpialidocious",
            dmg(),
        ),
        row(
            "gba_unicode",
            GBA,
            "Straße der Édition Ångström Ωmega",
            gba_rom(),
        ),
        row("text_all_brackets", GBC, "(Proto)", colour()),
        row("text_ink", GBA, "Ink", gba_rom()).colours(&[[0xff, 0xff, 0xff], [0, 0, 0]]),
        // Other entry points (41-45): text_label with a custom colour, bare_face; interior, backing and the
        // flattened stack are gated on every row.
        row("text_custom_colour", GBC, "Custom Colour (Japan)", colour())
            .colours(&[[0x12, 0x80, 0xee]]),
        row("bare_gba", GBA, "Bare", gba_rom())
            .choose(Auto, BLUE, Clear)
            .label(Label::Bare),
        row("bare_gb", GB, "Bare", dmg())
            .choose(Auto, 0xc0282c, Glitter)
            .label(Label::Bare),
        row("bare_gbc", GBC, "Bare", colour()).label(Label::Bare),
    ]
}
