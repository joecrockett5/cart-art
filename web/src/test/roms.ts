// Synthetic ROMs with valid headers, for tests only. Never commit real ROMs (.claude/rules/testing.md).

export interface GbaRomOptions {
  /** 12 chars max, ASCII. */
  title?: string;
  /** 4 chars, e.g. 'AXVE' (the first three select the default shell). */
  gameCode?: string;
  /** Total size in bytes (min 0xC0). */
  size?: number;
  /** Seed for the filler bytes after the header, so CRCs differ between ROMs. */
  seed?: number;
}

export interface GbRomOptions {
  /** 11–16 chars max, ASCII. */
  title?: string;
  /** 0x143: 0x00 DMG only, 0x80 CGB-enhanced, 0xC0 CGB-only. */
  cgbFlag?: number;
  /** 0x146: 0x03 for SGB support. */
  sgbFlag?: number;
  size?: number;
  seed?: number;
}

function ascii(buf: Uint8Array, at: number, text: string, max: number): void {
  for (let i = 0; i < Math.min(text.length, max); i++) buf[at + i] = text.charCodeAt(i) & 0x7f;
}

function fill(buf: Uint8Array, from: number, seed: number): void {
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = from; i < buf.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    buf[i] = x & 0xff;
  }
}

export function makeGbaRom(opts: GbaRomOptions = {}): Uint8Array {
  const size = Math.max(opts.size ?? 0x400, 0xc0);
  const rom = new Uint8Array(size);
  fill(rom, 0xc0, opts.seed ?? 1);
  // ARM branch at 0x00 over the header.
  rom.set([0x2e, 0x00, 0x00, 0xea], 0);
  ascii(rom, 0xa0, opts.title ?? 'SYNTHETIC', 12);
  ascii(rom, 0xac, opts.gameCode ?? 'ZZZE', 4);
  ascii(rom, 0xb0, '01', 2); // maker code
  rom[0xb2] = 0x96; // fixed value
  let chk = 0;
  for (let i = 0xa0; i <= 0xbc; i++) chk = (chk - rom[i]!) & 0xff;
  rom[0xbd] = (chk - 0x19) & 0xff;
  return rom;
}

export function makeGbRom(opts: GbRomOptions = {}): Uint8Array {
  const size = Math.max(opts.size ?? 0x8000, 0x150);
  const rom = new Uint8Array(size);
  fill(rom, 0x150, opts.seed ?? 1);
  rom.set([0x00, 0xc3, 0x50, 0x01], 0x100); // nop; jp 0x150
  const titleMax = opts.cgbFlag ? 15 : 16;
  ascii(rom, 0x134, opts.title ?? 'SYNTHETIC', titleMax);
  if (opts.cgbFlag !== undefined) rom[0x143] = opts.cgbFlag;
  rom[0x146] = opts.sgbFlag ?? 0;
  rom[0x147] = 0x00; // ROM only
  rom[0x148] = 0x00; // 32 KiB
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - rom[i]! - 1) & 0xff;
  rom[0x14d] = x;
  return rom;
}

/** A `File` the way `<input webkitdirectory>` gives it, with `webkitRelativePath`. */
export function romFile(bytes: Uint8Array, relativePath: string, lastModified = 1_700_000_000_000): File {
  const name = relativePath.split('/').pop()!;
  const file = new File([bytes as BlobPart], name, { lastModified });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

/** slot-mini's `header_rom` (tests/gb.rs:98-106): a bare GB header of `len` bytes, everything else zero. */
export function gbHeaderRom(title: string, code: string, cgb: number, dest: number, len = 0x150): Uint8Array {
  const bytes = new Uint8Array(Math.max(len, 0x150));
  bytes.set(new TextEncoder().encode(title), 0x134);
  bytes.set(new TextEncoder().encode(code), 0x13f);
  bytes[0x143] = cgb;
  bytes[0x14a] = dest;
  return bytes.subarray(0, len);
}

/** A bare GBA header (03-file-formats §2.4): title at 0xA0, code at 0xAC, `len` bytes, everything else zero. */
export function gbaHeaderRom(title: Uint8Array | string, code: string, len = 0xb0): Uint8Array {
  const bytes = new Uint8Array(Math.max(len, 0xb0));
  bytes.set(typeof title === 'string' ? new TextEncoder().encode(title) : title, 0xa0);
  bytes.set(new TextEncoder().encode(code), 0xac);
  return bytes.subarray(0, len);
}
