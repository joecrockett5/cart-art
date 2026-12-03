// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-store/src/gb.rs (Header::parse, Class, class_of)
//   crates/slot-mini-store/src/gba.rs (text_from_bytes, the code at 0xAC)
//   crates/slot-mini-store/src/header_index.rs (gba_code: unreadable means "")
// Changes: headers are parsed from the first bytes of the ROM instead of read from a path; no std::fs,
//   no cache (the cache only remembers what these functions return).
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

const TITLE_OFF: usize = 0x134;
const TITLE_LEN: usize = 11;
const CGB_OFF: usize = 0x143;
const CODE_OFF: usize = 0x13f;
const DEST_OFF: usize = 0x14a;
/// gb.rs: `HEADER_LEN`.
pub const GB_HEADER_LEN: usize = 0x150;

const GBA_CODE_OFF: usize = 0xac;
const GBA_CODE_LEN: usize = 4;

/// A Game Boy cartridge header (gb.rs `Header`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GbHeader {
    pub title: String,
    pub code: String,
    pub cgb: u8,
    pub japan: bool,
}

impl GbHeader {
    /// gb.rs `Header::parse`: needs 0x150 bytes.
    pub fn parse(bytes: &[u8]) -> Option<GbHeader> {
        let bytes = bytes.get(..GB_HEADER_LEN)?;
        let title = &bytes[TITLE_OFF..][..TITLE_LEN];
        let end = title.iter().position(|b| *b == 0).unwrap_or(TITLE_LEN);
        let code = &bytes[CODE_OFF..CODE_OFF + 4];
        let is_code = code
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
        Some(GbHeader {
            title: String::from_utf8_lossy(&title[..end]).trim().to_string(),
            code: if is_code {
                String::from_utf8_lossy(code).into_owned()
            } else {
                String::new()
            },
            cgb: bytes[CGB_OFF],
            japan: bytes[DEST_OFF] == 0,
        })
    }

    pub fn class(&self) -> Class {
        class_of(Some(self.cgb))
    }
}

/// gb.rs `Class`: what the CGB flag at 0x143 says.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Class {
    Original,
    DualMode,
    ColourOnly,
}

fn class_of(flag: Option<u8>) -> Class {
    match flag {
        Some(0xc0) => Class::ColourOnly,
        Some(0x80) => Class::DualMode,
        _ => Class::Original,
    }
}

/// gb.rs `class(rom)`: the flag byte alone, for a file too short for a whole header.
pub fn class_of_bytes(rom: &[u8]) -> Class {
    class_of(rom.get(CGB_OFF).copied())
}

/// gb.rs `cached_class`: the parsed header's class, or the flag byte alone.
pub fn gb_class(rom: &[u8]) -> Class {
    match GbHeader::parse(rom) {
        Some(h) => h.class(),
        None => class_of_bytes(rom),
    }
}

/// gba.rs `header_code` as `header_index::gba_code` uses it: the 4-byte code at 0xAC, cut at NUL, strict
/// UTF-8, trimmed; anything unreadable is "".
pub fn gba_code(rom: &[u8]) -> String {
    rom.get(GBA_CODE_OFF..GBA_CODE_OFF + GBA_CODE_LEN)
        .and_then(text_from_bytes)
        .unwrap_or_default()
}

fn text_from_bytes(buf: &[u8]) -> Option<String> {
    let end = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
    let text = std::str::from_utf8(&buf[..end]).ok()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn padding_is_trimmed_but_interior_spaces_are_kept() {
        assert_eq!(text_from_bytes(b"AXVE").as_deref(), Some("AXVE"));
        assert_eq!(text_from_bytes(b"AB\0\0").as_deref(), Some("AB"));
        assert_eq!(text_from_bytes(&[0u8; 4]), None);
        assert_eq!(gba_code(&[0u8; 0xaf]), "");
    }

    #[test]
    fn a_short_gb_rom_still_has_a_class() {
        let mut rom = vec![0u8; 0x144];
        rom[0x143] = 0xc0;
        assert!(GbHeader::parse(&rom).is_none());
        assert_eq!(gb_class(&rom), Class::ColourOnly);
        assert_eq!(gb_class(&rom[..0x143]), Class::Original);
    }
}
