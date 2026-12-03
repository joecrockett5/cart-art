// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-ui/src/shell.rs (Finish, Shell, the tables, shell_for, lookup, by_code, gb_shell_from)
//   crates/slot-mini-ui/src/cart.rs (gb_shell_of)
//   crates/slot-mini-store/src/cart_shell.rs (Outline, ShellFinish, ShellChoice)
// Changes: a cart is (system, header bytes, choice) instead of a `Cart` with a ROM path; the ROM's header is
//   parsed from bytes (header.rs); the shape is returned as a `Mould`.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

use crate::geom::Mould;
use crate::header::{gb_class, gba_code, Class, GbHeader};

/// The folder a ROM is in (slot-mini `Platform`; GBAV is not supported by the app).
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum System {
    Gba,
    Gb,
    Gbc,
}

/// cart_shell.rs `Outline`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Outline {
    Auto,
    Notched,
    Rounded,
}

/// cart_shell.rs `ShellFinish`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum ShellFinish {
    Solid,
    Clear,
    Glitter,
}

/// cart_shell.rs `ShellChoice`: one `cart_shell.txt` value.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct ShellChoice {
    pub outline: Outline,
    pub colour: [u8; 3],
    pub finish: ShellFinish,
}

/// shell.rs `Finish`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Finish {
    Solid,
    Translucent,
    Glitter,
}

/// shell.rs `Shell`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Shell {
    pub colour: [u8; 3],
    pub finish: Finish,
}

pub const DEFAULT_SHELL: Shell = Shell {
    colour: [0x35, 0x35, 0x3a],
    finish: Finish::Solid,
};

const fn shell(colour: [u8; 3], finish: Finish) -> Shell {
    Shell { colour, finish }
}

const EXACT: &[(&str, Shell)] = &[
    ("AXV", shell([0xc2, 0x33, 0x2e], Finish::Translucent)),
    ("AXP", shell([0x2f, 0x5c, 0xc0], Finish::Translucent)),
    ("BPE", shell([0x39, 0x9c, 0x3c], Finish::Translucent)),
    ("BPR", shell([0xd8, 0x52, 0x24], Finish::Solid)),
    ("BPG", shell([0x63, 0xb0, 0x44], Finish::Solid)),
    ("U3I", CLEAR),
    ("U32", CLEAR),
    ("U33", CLEAR),
    ("V49", shell([0xa9, 0x51, 0x3b], Finish::Solid)),
    ("KYGE", YOSHI),
    ("KYGP", YOSHI),
    ("RZW", shell([0x5f, 0x62, 0x64], Finish::Translucent)),
    ("RZWJ", shell([0xec, 0xee, 0xe8], Finish::Solid)),
];

const CLEAR: Shell = shell([0xd9, 0xdb, 0xd8], Finish::Translucent);
const YOSHI: Shell = shell([0x2f, 0x8f, 0x4e], Finish::Solid);

const FAMILY: &[(u8, Shell)] = &[(b'M', shell([0xc6, 0xc6, 0xc9], Finish::Solid))];

pub const DMG_SHELL: Shell = shell([0x9a, 0x97, 0x8f], Finish::Solid);
pub const DUAL_MODE_SHELL: Shell = shell([0x33, 0x30, 0x31], Finish::Solid);
pub const GB_CLEAR_SHELL: Shell = shell([0x7c, 0x7a, 0x8a], Finish::Translucent);

const GB_CODES: &[(&str, Shell)] = &[
    ("AAU", shell([0xb3, 0x8b, 0x3a], Finish::Solid)),
    ("AAUJ", DUAL_MODE_SHELL),
    ("AAX", shell([0xa9, 0xaa, 0xa7], Finish::Solid)),
    ("AAXJ", DUAL_MODE_SHELL),
    ("BYT", CRYSTAL),
    ("BXT", CRYSTAL),
    ("KTN", KIRBY),
    ("KKK", KIRBY),
    ("KCE", shell([0x1f, 0x9f, 0xb6], Finish::Translucent)),
    ("VCA", shell([0xf0, 0xa9, 0x5e], Finish::Translucent)),
    ("VPHJ", shell([0xe2, 0xb4, 0x13], Finish::Solid)),
    ("BMG", DUAL_MODE_SHELL),
];

const GB_OVERSEAS_TITLES: &[(&str, Shell)] = &[
    ("POKEMON RED", shell([0xc0, 0x28, 0x2c], Finish::Solid)),
    ("POKEMON BLU", shell([0x2b, 0x3a, 0x88], Finish::Solid)),
    ("POKEMON YEL", shell([0xe9, 0xa8, 0x26], Finish::Solid)),
];

const CRYSTAL: Shell = shell([0x86, 0xb9, 0xbf], Finish::Glitter);
const KIRBY: Shell = shell([0xec, 0x94, 0xb4], Finish::Translucent);

/// shell.rs `shell_for`: the choice if there is one, else the header's default.
pub fn shell_for(system: System, rom: &[u8], choice: Option<ShellChoice>) -> Shell {
    if let Some(shell) = choice.map(chosen_shell) {
        return shell;
    }
    match system {
        System::Gba => gba_shell_for(&gba_code(rom)),
        System::Gb | System::Gbc => gb_shell_from(GbHeader::parse(rom).as_ref(), rom),
    }
}

fn chosen_shell(choice: ShellChoice) -> Shell {
    let finish = match choice.finish {
        ShellFinish::Solid => Finish::Solid,
        ShellFinish::Clear => Finish::Translucent,
        ShellFinish::Glitter => Finish::Glitter,
    };
    shell(choice.colour, finish)
}

pub fn gba_shell_for(code: &str) -> Shell {
    lookup(code, EXACT, FAMILY)
}

fn gb_shell_from(h: Option<&GbHeader>, rom: &[u8]) -> Shell {
    let Some(h) = h else {
        return flag_shell(crate::header::class_of_bytes(rom));
    };
    let by_title = || {
        GB_OVERSEAS_TITLES
            .iter()
            .find(|(t, _)| !h.japan && *t == h.title)
            .map(|(_, s)| *s)
    };
    by_code(&h.code, GB_CODES)
        .or_else(by_title)
        .unwrap_or_else(|| flag_shell(h.class()))
}

fn flag_shell(class: Class) -> Shell {
    match class {
        Class::Original => DMG_SHELL,
        Class::DualMode => DUAL_MODE_SHELL,
        Class::ColourOnly => GB_CLEAR_SHELL,
    }
}

fn lookup(code: &str, exact: &[(&str, Shell)], family: &[(u8, Shell)]) -> Shell {
    if let Some(s) = by_code(code, exact) {
        return s;
    }
    if let Some(first) = code.as_bytes().first() {
        if let Some((_, s)) = family.iter().find(|(k, _)| k == first) {
            return *s;
        }
    }
    DEFAULT_SHELL
}

fn by_code(code: &str, table: &[(&str, Shell)]) -> Option<Shell> {
    let whole: String = code.chars().take(4).collect();
    let prefix: String = code.chars().take(3).collect();
    [whole, prefix]
        .iter()
        .find_map(|key| table.iter().find(|(k, _)| k == key).map(|(_, s)| *s))
}

/// cart.rs `gb_shell_of`, as a mould: GBA carts are always GBA; a GB/GBC choice's outline wins; `auto` (or no
/// choice) takes the outline from the header's CGB flag.
pub fn mould_for(system: System, rom: &[u8], choice: Option<ShellChoice>) -> Mould {
    match system {
        System::Gba => Mould::Gba,
        System::Gb | System::Gbc => match choice.map(|c| c.outline) {
            Some(Outline::Notched) => Mould::Notched,
            Some(Outline::Rounded) => Mould::Rounded,
            _ => header_mould(rom),
        },
    }
}

/// The outline a GB/GBC header asks for (`Outline::Auto`).
pub fn header_mould(rom: &[u8]) -> Mould {
    match gb_class(rom) {
        Class::ColourOnly => Mould::Rounded,
        Class::Original | Class::DualMode => Mould::Notched,
    }
}

/// The header's default as a choice (`HeaderFacts.defaultShell`): `shell_for` with no choice, the finish named
/// as `cart_shell.txt` names it, and the outline the header asks for. GBA has no outline to choose, so its
/// default outline is `auto`, as slot-mini's studio writes for every header default (studio.rs:142-146).
pub fn default_choice(system: System, rom: &[u8]) -> ShellChoice {
    let shell = shell_for(system, rom, None);
    let outline = match system {
        System::Gba => Outline::Auto,
        System::Gb | System::Gbc => match header_mould(rom) {
            Mould::Rounded => Outline::Rounded,
            _ => Outline::Notched,
        },
    };
    let finish = match shell.finish {
        Finish::Solid => ShellFinish::Solid,
        Finish::Translucent => ShellFinish::Clear,
        Finish::Glitter => ShellFinish::Glitter,
    };
    ShellChoice {
        outline,
        colour: shell.colour,
        finish,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_four_letter_key_wins() {
        assert_eq!(gba_shell_for("RZWJ").colour, [0xec, 0xee, 0xe8]);
        assert_eq!(gba_shell_for("RZWE").colour, [0x5f, 0x62, 0x64]);
        assert_eq!(gba_shell_for("MZZE").colour, [0xc6, 0xc6, 0xc9]);
        assert_eq!(gba_shell_for(""), DEFAULT_SHELL);
    }
}
