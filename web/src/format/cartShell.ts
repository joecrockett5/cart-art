// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-store/src/ini.rs, crates/slot-mini-ui/src/cart_shell.rs
// Changes: TypeScript translation of the INI reader/editor and the shell-choice parser, keeping Rust's `str::trim`,
//   `str::lines` and `split_whitespace` semantics (docs/research/03-file-formats.md §4, reference port §4.9,
//   differentially tested against slot-mini on 20,000 cases).
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

import type { ShellChoice } from '../types';

/** Rust `char::is_whitespace` (Unicode White_Space). */
const WS = new Set(
  [
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005,
    0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  ].map((c) => String.fromCodePoint(c)),
);

/** Rust `str::trim`. */
export function rustTrim(s: string): string {
  const cps = [...s];
  let a = 0;
  let b = cps.length;
  while (a < b && WS.has(cps[a]!)) a++;
  while (b > a && WS.has(cps[b - 1]!)) b--;
  return cps.slice(a, b).join('');
}

/** Rust `str::lines`: split on `\n`, strip one `\r` before it, no empty last line. */
export function rustLines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n');
  const last = parts.pop()!; // '' when text ends with '\n'
  const out = parts.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (last !== '') out.push(last); // unterminated: keeps a trailing '\r'
  return out;
}

function entry(line: string): [string, string] | null {
  line = rustTrim(line);
  if (line === '' || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) return null;
  const at = line.indexOf('=');
  if (at < 0) return null;
  const key = rustTrim(line.slice(0, at));
  return key === '' ? null : [key, rustTrim(line.slice(at + 1))];
}

/** `ini::parse`: later duplicates of the same raw key win. */
export function iniParse(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of rustLines(text)) {
    const e = entry(l);
    if (e) m.set(e[0], e[1]);
  }
  return m;
}

/** `ini::set`: replace the first line for `key` (dropping later ones), or append; `null` removes. Throws a
 * RangeError when the entry could not be read back as itself. */
export function iniSet(text: string, key: string, value: string | null): string {
  const v = value ?? 'x';
  const probe = `${key} = ${v}`;
  const e = entry(probe);
  if (rustLines(probe).length !== 1 || !e || e[0] !== key || e[1] !== v) {
    throw new RangeError(`cannot hold the entry ${probe}`);
  }
  const line = value === null ? null : `${key} = ${value}`;
  let out = '';
  let replaced = false;
  for (const l of rustLines(text)) {
    const en = entry(l);
    if (!(en && en[0] === key)) out += l + '\n';
    else if (!replaced && line !== null) {
      out += line + '\n';
      replaced = true;
    }
  }
  if (!replaced && line !== null) out += line + '\n';
  return out;
}

/** `cart_shell::key`: the NFC form of the stem. */
export const shellKey = (stem: string): string => stem.normalize('NFC');

/** Whether a stem can ever have a `cart_shell.txt` line (Cart Studio's `shell_key_ok`). */
export function keyOk(stem: string): boolean {
  try {
    iniSet('', stem, null);
    return true;
  } catch {
    return false;
  }
}

const OUTLINES = ['auto', 'notched', 'rounded'] as const;
const FINISHES = ['solid', 'clear', 'glitter'] as const;

/** `ShellChoice::parse`: exactly three whitespace-separated lower-case words; hex in either case. */
export function parseChoice(value: string): ShellChoice | null {
  const words: string[] = [];
  let cur = '';
  for (const ch of value) {
    if (WS.has(ch)) {
      if (cur) words.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) words.push(cur);
  if (words.length !== 3) return null;
  const [o, hex, f] = words as [string, string, string];
  const outline = OUTLINES.find((x) => x === o);
  const finish = FINISHES.find((x) => x === f);
  if (!outline || !finish || !/^[0-9A-Fa-f]{6}$/.test(hex)) return null;
  return { outline, colour: hex.toLowerCase(), finish };
}

export const toValue = (c: ShellChoice): string => `${c.outline} ${c.colour} ${c.finish}`;

/** `cart_shell::choices`: one file's readable choices, keyed by NFC stem. */
export function choices(text: string): Map<string, ShellChoice> {
  const m = new Map<string, ShellChoice>();
  for (const [k, v] of iniParse(text)) {
    const c = parseChoice(v);
    if (c) m.set(shellKey(k), c);
  }
  return m;
}

/** `cart_shell::layered`: the user file over the system file; `auto` in the user file removes the system choice. */
export function layered(system: string, labels: string): Map<string, ShellChoice> {
  const out = choices(system);
  for (const [stem, value] of iniParse(labels)) {
    if (rustTrim(value) === 'auto') out.delete(shellKey(stem));
    else {
      const c = parseChoice(value);
      if (c) out.set(shellKey(stem), c);
    }
  }
  return out;
}

/** `cart_shell::set_line`: remove other raw spellings of the same NFC key, then set (or remove, with null). */
export function setLine(text: string, stem: string, value: string | null): string {
  const want = shellKey(stem);
  for (const raw of [...iniParse(text).keys()].filter((k) => shellKey(k) === want && k !== want)) {
    text = iniSet(text, raw, null);
  }
  return iniSet(text, want, value);
}

/**
 * The value `cart_shell::write_choice` writes for a stem: the choice, or on reset (`undefined`) `auto` when the
 * system file has a choice for the key (so the user layer removes it), otherwise `null` (remove the line).
 */
export function choiceLineValue(
  system: Map<string, ShellChoice>,
  stem: string,
  choice?: ShellChoice,
): string | null {
  if (choice) return toValue(choice);
  return system.has(shellKey(stem)) ? 'auto' : null;
}

/** Decode a `cart_shell.txt` the way slot-mini does: strict UTF-8, BOM kept as a character. null = unreadable. */
export function decodeShellFile(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
