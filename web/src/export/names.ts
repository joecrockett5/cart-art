// File names for exports (brief §4.5, docs/ARCHITECTURE.md §8, docs/research/03-file-formats.md §3, §5.3).
// Names keep the ROM's own spelling of the stem: exact code points, never trimmed or normalised.

import { SYSTEMS, type System } from '../types';

/** One cart on its own: `<stem>.png` (`Pokemon - Emerald Version (USA).gba` → `…(USA).png`). */
export function pngFileName(stem: string): string {
  return `${stem}.png`;
}

/** A cart in the images zip: `GBA/<stem>.png`, `GB/…`, `GBC/…`. */
export function imageEntryName(system: System, stem: string): string {
  return `${system}/${stem}.png`;
}

/** A label in the `Labels/` zip: `Labels/<SYS>/<file>`. */
export function labelEntryName(system: System, file: string): string {
  return `Labels/${system}/${file}`;
}

export const CART_SHELL_ENTRY = 'Labels/cart_shell.txt';

/** How the device pairs a label file with a ROM: `${system}/${name.toLowerCase()}` (03 §3, schema `lookup`). */
export function labelLookup(system: System, stem: string): string {
  return `${system}/${`${stem}.png`.toLowerCase()}`;
}

/** Compare by code point (= UTF-8 byte order), independent of locale. */
export function compareCodePoints(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** The fixed export order: system (GBA, GB, GBC), then stem by code point. */
export function byPlatformThenStem<T extends { system: System; stem: string }>(a: T, b: T): number {
  return SYSTEMS.indexOf(a.system) - SYSTEMS.indexOf(b.system) || compareCodePoints(a.stem, b.stem);
}

// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\x00-\x7f]/;
export function isAscii(s: string): boolean {
  return !NON_ASCII.test(s);
}

/**
 * Names that differ only by case overwrite each other when unzipped on Windows or macOS (and the device pairs
 * labels case-insensitively). One warning per clash.
 */
export function caseClashWarnings(names: string[]): string[] {
  const seen = new Map<string, string>();
  const out: string[] = [];
  for (const name of names) {
    const low = name.toLowerCase();
    const first = seen.get(low);
    if (first === undefined) seen.set(low, name);
    else out.push(`${first} and ${name} differ only in case: unzipping on Windows or macOS keeps only one.`);
  }
  return out;
}
