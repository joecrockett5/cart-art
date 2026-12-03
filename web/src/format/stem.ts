// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-store/src/platform.rs, crates/slot-mini-store/src/scan.rs
// Changes: TypeScript; Rust `Path::file_stem`/`extension` semantics on a bare file name; the platform extension
//   lists split into ROMs and archives (zip/7z are reported as "zipped", docs/DECISIONS.md D11); a plain-folder
//   rule (.gba/.gb/.gbc by extension) that slot-mini does not have; the label lookup key of `scan_of`.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.
//
// Names, stems and keys: docs/research/03-file-formats.md §1, §3.

import type { System } from '../types';

/** slot-mini `is_hidden`: dotfiles, including macOS `._` AppleDouble files. */
export const isHidden = (name: string): boolean => name.startsWith('.');

/** Rust `Path::file_stem` of a bare file name: `a.b.gba` → `a.b`, `foo.` → `foo`, `.gba` → `.gba`. */
export function stemOf(name: string): string {
  if (name === '..') return name;
  const at = name.lastIndexOf('.');
  return at <= 0 ? name : name.slice(0, at);
}

/** Rust `Path::extension`: `undefined` when there is none (`.gba`, `foo`), `''` for `foo.`. */
export function extensionOf(name: string): string | undefined {
  if (name === '..') return undefined;
  const at = name.lastIndexOf('.');
  return at <= 0 ? undefined : name.slice(at + 1);
}

/** ROM extensions per platform folder (platform.rs:46-51), without the archives. */
export const ROM_EXTENSIONS: Record<System, readonly string[]> = {
  GBA: ['gba', 'bin'],
  GB: ['gb', 'gbc', 'dmg', 'bin'],
  GBC: ['gb', 'gbc', 'dmg', 'bin'],
};
/** Listed by slot-mini as carts but never unpacked; cart-art lists them as "not supported yet". */
export const ARCHIVE_EXTENSIONS: readonly string[] = ['zip', '7z'];
/** A plain folder (no platform folders): the extension decides the platform (DECISIONS D11). */
export const PLAIN_EXTENSIONS: Readonly<Record<string, System>> = { gba: 'GBA', gb: 'GB', gbc: 'GBC' };

export type NameClass =
  | { kind: 'rom'; system: System; stem: string }
  | { kind: 'zipped'; stem: string }
  | { kind: 'hidden' }
  /** Not a ROM here. `romLike` marks extensions that are ROMs elsewhere (worth reporting). */
  | { kind: 'other'; romLike: boolean };

const ROM_LIKE = new Set(['gba', 'gb', 'gbc', 'dmg', 'bin', 'agb', 'cgb']);

/**
 * Classify a file name. `folder` is the platform folder it sits in (Onion `Roms/<SYS>/`, slot `Games/<SYS>/`), or
 * `null` for a plain folder. Extensions compare ASCII case-insensitively (`Platform::accepts`).
 */
export function classifyName(name: string, folder: System | null): NameClass {
  if (isHidden(name)) return { kind: 'hidden' };
  const ext = extensionOf(name);
  if (ext === undefined || ext === '') return { kind: 'other', romLike: false };
  const lower = asciiLower(ext);
  const stem = stemOf(name);
  if (ARCHIVE_EXTENSIONS.includes(lower)) return { kind: 'zipped', stem };
  if (folder) {
    return ROM_EXTENSIONS[folder].includes(lower)
      ? { kind: 'rom', system: folder, stem }
      : { kind: 'other', romLike: ROM_LIKE.has(lower) };
  }
  const system = PLAIN_EXTENSIONS[lower];
  return system ? { kind: 'rom', system, stem } : { kind: 'other', romLike: ROM_LIKE.has(lower) };
}

/** Rust `eq_ignore_ascii_case` folds ASCII only. */
export function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** `cart_shell::key`: the NFC form of the stem (shared across systems). */
export const cartKey = (stem: string): string => stem.normalize('NFC');

/** Cart id: `${system}/${key}` (docs/ARCHITECTURE.md §3.1). */
export const cartId = (system: System, stem: string): string => `${system}/${cartKey(stem)}`;

/**
 * The device's label lookup for a ROM (scan.rs:92-94): `${stem}.png` lower-cased (Unicode, full mapping), exact
 * code points, **not** NFC. Prefixed with the system because labels are per platform folder.
 */
export const labelLookup = (system: System, stem: string): string =>
  `${system}/${`${stem}.png`.toLowerCase()}`;

/** The key an imported `Labels/<SYS>/<name>` file is found under (`listing`: `name.to_lowercase()`). */
export const importedLabelLookup = (system: System, fileName: string): string =>
  `${system}/${fileName.toLowerCase()}`;

/** Whether a `Labels/<SYS>/` entry can ever pair with a ROM: not hidden, and `.png` in any case. */
export const isLabelFileName = (name: string): boolean =>
  !isHidden(name) && name.toLowerCase().endsWith('.png') && name.length > 4;

/** Compare by Unicode code points (Rust's `str`/`PathBuf` byte order), not UTF-16 code units. */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.codePointAt(i)!;
    const y = b.codePointAt(i)!;
    if (x !== y) return x - y;
    if (x > 0xffff) i++;
  }
  return a.length - b.length;
}
