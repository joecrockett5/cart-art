// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-store/src/gba.rs, crates/slot-mini-store/src/gb.rs
// Changes: TypeScript over the first ≤ 0x150 bytes already read (no file I/O); `header_clean` and the GB header
//   checksum become a display warning instead of a launch check (docs/research/03-file-formats.md §1.3, §2).
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.
//
// Display-only parsing. The renderer is the single source of truth for class, code and default shell
// (`RenderApi.headerFacts`, docs/ARCHITECTURE.md §4.2).

import type { System } from '../types';
import { rustTrim } from './cartShell';

/** How many bytes ingest reads from the start of each ROM. */
export const HEADER_BYTES = 0x150;

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const lossyUtf8 = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

function untilNul(buf: Uint8Array): Uint8Array {
  const end = buf.indexOf(0);
  return end < 0 ? buf : buf.subarray(0, end);
}

/** gba.rs `text_from_bytes`: up to the first NUL, strict UTF-8, Rust `trim`; empty or invalid → null. */
export function textFromBytes(buf: Uint8Array): string | null {
  let text: string;
  try {
    text = strictUtf8.decode(untilNul(buf));
  } catch {
    return null;
  }
  text = rustTrim(text);
  return text === '' ? null : text;
}

// ---------------------------------------------------------------- GBA

/** gba.rs `header_title_code`: both fields from 0xA0..0xB0, or `null` when the file is shorter than 0xB0. */
export function gbaTitleCode(head: Uint8Array): { title: string; code: string } | null {
  if (head.length < 0xb0) return null;
  return {
    title: textFromBytes(head.subarray(0xa0, 0xac)) ?? '',
    code: textFromBytes(head.subarray(0xac, 0xb0)) ?? '',
  };
}

/** gba.rs `header_clean`: branch at 0x03, fixed 0x96 at 0xB2, ≤ 16 MiB, at least 0xB3 bytes. */
export function gbaHeaderClean(head: Uint8Array, fileSize: number): boolean {
  return head.length >= 0xb3 && head[3] === 0xea && head[0xb2] === 0x96 && fileSize <= 16 * 1024 * 1024;
}

// ---------------------------------------------------------------- GB / GBC

export type GbClass = 'Original' | 'DualMode' | 'ColourOnly';

export interface GbHeader {
  title: string;
  code: string;
  cgb: number;
  japan: boolean;
}

/** gb.rs `Header::parse`: null unless there are at least 0x150 bytes. */
export function parseGbHeader(bytes: Uint8Array): GbHeader | null {
  if (bytes.length < HEADER_BYTES) return null;
  const code = bytes.subarray(0x13f, 0x143);
  const isCode = code.every((b) => (b >= 0x41 && b <= 0x5a) || (b >= 0x30 && b <= 0x39));
  return {
    title: rustTrim(lossyUtf8.decode(untilNul(bytes.subarray(0x134, 0x134 + 11)))),
    code: isCode ? String.fromCharCode(...code) : '',
    cgb: bytes[0x143]!,
    japan: bytes[0x14a] === 0,
  };
}

/** gb.rs `title`: 11 bytes at 0x134, strict UTF-8; null when short, invalid or empty. */
export function gbTitle(bytes: Uint8Array): string | null {
  if (bytes.length < 0x134 + 11) return null;
  return textFromBytes(bytes.subarray(0x134, 0x134 + 11));
}

/** gb.rs `cgb_flag`: the byte at 0x143, if the file has one. */
export const gbCgbFlag = (bytes: Uint8Array): number | undefined =>
  bytes.length > 0x143 ? bytes[0x143] : undefined;

/** gb.rs `class_of`: only exactly 0xC0 and 0x80 count. */
export function gbClass(flag: number | undefined): GbClass {
  return flag === 0xc0 ? 'ColourOnly' : flag === 0x80 ? 'DualMode' : 'Original';
}

/** The header checksum at 0x14D over 0x134..=0x14C (Pan Docs). slot-mini never checks it. */
export function gbHeaderChecksumOk(bytes: Uint8Array): boolean {
  if (bytes.length < 0x14e) return false;
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - bytes[i]! - 1) & 0xff;
  return x === bytes[0x14d];
}

// ---------------------------------------------------------------- display

export interface HeaderDisplay {
  title: string;
  gameCode: string;
  cgbFlag?: number;
  headerWarning?: string;
}

/**
 * The display fields of `RomInfo` from the first ≤ 0x150 bytes. `system` is the platform folder's: the header
 * never decides the platform (DECISIONS D11). Warnings never reject a ROM.
 */
export function headerDisplay(system: System, head: Uint8Array, fileSize: number): HeaderDisplay {
  if (system === 'GBA') {
    const tc = gbaTitleCode(head);
    const out: HeaderDisplay = { title: tc?.title ?? '', gameCode: tc?.code ?? '' };
    if (!gbaHeaderClean(head, fileSize)) {
      out.headerWarning =
        fileSize > 16 * 1024 * 1024
          ? 'Larger than 16 MiB: slot-mini will not launch it.'
          : 'The GBA header looks wrong (no branch at 0x03 or no 0x96 at 0xB2).';
    }
    return out;
  }
  const h = parseGbHeader(head);
  const out: HeaderDisplay = {
    title: h ? h.title : (gbTitle(head) ?? ''),
    gameCode: h?.code ?? '',
  };
  const flag = gbCgbFlag(head);
  if (flag !== undefined) out.cgbFlag = flag;
  if (!h) out.headerWarning = 'The file is too short for a Game Boy header.';
  else if (!gbHeaderChecksumOk(head)) out.headerWarning = 'The Game Boy header checksum is wrong.';
  return out;
}
