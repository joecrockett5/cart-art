// A streaming, store-only zip writer (docs/ARCHITECTURE.md §8, docs/research/03-file-formats.md §5.3).
// Modelled on Cart Studio's `src/zip.rs` (store-only, UTF-8 names, version 20, fixed 1980-01-01 date, no Zip64);
// written afresh in TypeScript, so it carries no port header. Differences: entries are written with a data
// descriptor (flag bit 3), and each entry is handed to the sink as soon as it is added, so an archive of hundreds of
// carts never sits in memory.
//
// The output is deterministic: the same names and bytes in the same order give the same archive.

import { crc32 } from '../format/crc32';

const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** 2.0: the lowest version that knows stored entries in folders. Host byte 0 (MS-DOS), as Cart Studio writes. */
const VERSION = 20;
/** Bit 3: sizes and CRC follow the data in a descriptor. Bit 11: the name is UTF-8. */
const FLAGS = (1 << 3) | (1 << 11);
/** 1980-01-01 00:00, the earliest date the format has. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** 0xFFFF and 0xFFFFFFFF tell a reader to look for Zip64 records, which this writer never writes. */
export const MAX_ENTRIES = 0xfffe;
export const MAX_OFFSET = 0xfffffffe;

/** The archive would need Zip64 (≥ 4 GiB or ≥ 65,535 entries). */
export class ZipLimitError extends Error {
  override name = 'ZipLimitError';
}

export type ZipSink = (chunk: Uint8Array) => void | Promise<void>;

interface Entry {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

const utf8 = new TextEncoder();

export class ZipWriter {
  readonly #sink: ZipSink;
  readonly #entries: Entry[] = [];
  readonly #names = new Set<string>();
  readonly #maxEntries: number;
  readonly #maxOffset: number;
  #offset = 0;
  #finished = false;

  /** `limits` lowers the Zip64 thresholds (tests only). */
  constructor(sink: ZipSink, limits: { maxEntries?: number; maxOffset?: number } = {}) {
    this.#sink = sink;
    this.#maxEntries = Math.min(limits.maxEntries ?? MAX_ENTRIES, MAX_ENTRIES);
    this.#maxOffset = Math.min(limits.maxOffset ?? MAX_OFFSET, MAX_OFFSET);
  }

  /** Bytes handed to the sink so far. */
  get size(): number {
    return this.#offset;
  }

  get entries(): number {
    return this.#entries.length;
  }

  /** Whether `name` has been added (exact match). */
  has(name: string): boolean {
    return this.#names.has(name);
  }

  /** Add one stored file. `name` is a `/`-separated relative path. */
  async add(name: string, data: Uint8Array): Promise<void> {
    if (this.#finished) throw new Error('zip: already finished');
    checkName(name);
    if (this.#names.has(name)) throw new Error(`zip: duplicate entry ${name}`);
    const encoded = utf8.encode(name);
    if (encoded.length > 0xffff) throw new ZipLimitError(`zip: the name ${name} is too long`);
    if (this.#entries.length + 1 > this.#maxEntries) {
      throw new ZipLimitError(
        `A zip can hold at most ${this.#maxEntries} files; export fewer carts at a time.`,
      );
    }
    const length = 30 + encoded.length + data.length + 16;
    // The entry's own end, and the central directory that must follow, both have to stay under 4 GiB.
    const directoryAfter = this.#directorySize() + 46 + encoded.length + 22;
    if (this.#offset + length + directoryAfter > this.#maxOffset) {
      throw new ZipLimitError('The zip would be larger than 4 GiB; export fewer carts at a time.');
    }

    const crc = crc32(data);
    const out = new Uint8Array(length);
    const v = new DataView(out.buffer);
    let at = 0;
    const u16 = (x: number) => {
      v.setUint16(at, x, true);
      at += 2;
    };
    const u32 = (x: number) => {
      v.setUint32(at, x >>> 0, true);
      at += 4;
    };
    u32(LOCAL);
    u16(VERSION);
    u16(FLAGS);
    u16(0); // stored
    u16(DOS_TIME);
    u16(DOS_DATE);
    u32(0); // CRC, compressed and uncompressed sizes: in the descriptor (bit 3)
    u32(0);
    u32(0);
    u16(encoded.length);
    u16(0); // no extra field
    out.set(encoded, at);
    at += encoded.length;
    out.set(data, at);
    at += data.length;
    u32(DESCRIPTOR);
    u32(crc);
    u32(data.length);
    u32(data.length);

    const entry = { name: encoded, crc, size: data.length, offset: this.#offset };
    this.#entries.push(entry);
    this.#names.add(name);
    this.#offset += length;
    await this.#sink(out);
  }

  /** Write the central directory and its end record. */
  async finish(): Promise<void> {
    if (this.#finished) throw new Error('zip: already finished');
    this.#finished = true;
    const size = this.#directorySize();
    const out = new Uint8Array(size + 22);
    const v = new DataView(out.buffer);
    let at = 0;
    const u16 = (x: number) => {
      v.setUint16(at, x, true);
      at += 2;
    };
    const u32 = (x: number) => {
      v.setUint32(at, x >>> 0, true);
      at += 4;
    };
    for (const e of this.#entries) {
      u32(CENTRAL);
      u16(VERSION); // made by
      u16(VERSION); // needed
      u16(FLAGS);
      u16(0);
      u16(DOS_TIME);
      u16(DOS_DATE);
      u32(e.crc);
      u32(e.size);
      u32(e.size);
      u16(e.name.length);
      u16(0); // extra
      u16(0); // comment
      u16(0); // disk
      u16(0); // internal attributes
      u32(0); // external attributes
      u32(e.offset);
      out.set(e.name, at);
      at += e.name.length;
    }
    u32(END);
    u16(0);
    u16(0);
    u16(this.#entries.length);
    u16(this.#entries.length);
    u32(size);
    u32(this.#offset);
    u16(0); // comment
    this.#offset += out.length;
    await this.#sink(out);
  }

  #directorySize(): number {
    let n = 0;
    for (const e of this.#entries) n += 46 + e.name.length;
    return n;
  }
}

/** Names are relative, `/`-separated and plain: no empty, `.` or `..` segments, no `\` and no NUL. */
function checkName(name: string): void {
  const bad =
    name === '' ||
    name.includes('\\') ||
    name.includes('\0') ||
    name.split('/').some((s) => s === '' || s === '.' || s === '..');
  if (bad) throw new Error(`zip: bad entry name ${JSON.stringify(name)}`);
}
