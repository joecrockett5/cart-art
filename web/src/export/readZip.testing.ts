// A minimal, strict zip reader for tests: it checks every field this app's writer sets, so a test fails on any
// structural slip rather than on a lenient reader's guess.

import { crc32 } from '../format/crc32';

export interface ReadEntry {
  name: string;
  data: Uint8Array;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  offset: number;
}

export function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function fail(msg: string): never {
  throw new Error(`zip: ${msg}`);
}

export function readZip(zip: Uint8Array): ReadEntry[] {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u16 = (at: number) => v.getUint16(at, true);
  const u32 = (at: number) => v.getUint32(at, true);
  const end = zip.length - 22;
  if (end < 0 || u32(end) !== 0x06054b50) fail('no end record (or a comment)');
  const count = u16(end + 10);
  if (u16(end + 8) !== count || u16(end + 4) !== 0 || u16(end + 6) !== 0) fail('multi-disk');
  const dirSize = u32(end + 12);
  const dirAt = u32(end + 16);
  if (dirAt + dirSize !== end) fail('central directory not right before the end record');
  if (u16(end + 20) !== 0) fail('comment');

  const out: ReadEntry[] = [];
  let at = dirAt;
  let expectLocal = 0;
  const dec = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < count; i++) {
    if (u32(at) !== 0x02014b50) fail(`entry ${i}: bad central signature`);
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const time = u16(at + 12);
    const date = u16(at + 14);
    const crc = u32(at + 16);
    const csize = u32(at + 20);
    const usize = u32(at + 24);
    const nameLen = u16(at + 28);
    if (u16(at + 30) || u16(at + 32)) fail('extra or comment in central entry');
    const offset = u32(at + 42);
    const nameBytes = zip.subarray(at + 46, at + 46 + nameLen);
    const name = dec.decode(nameBytes);
    at += 46 + nameLen;
    if (csize !== usize) fail(`${name}: sizes differ for a stored entry`);
    if (offset !== expectLocal) fail(`${name}: entries are not back to back`);

    if (u32(offset) !== 0x04034b50) fail(`${name}: bad local signature`);
    if (u16(offset + 6) !== flags || u16(offset + 8) !== method) fail(`${name}: local/central mismatch`);
    if (u16(offset + 10) !== time || u16(offset + 12) !== date) fail(`${name}: local/central date mismatch`);
    if (u16(offset + 26) !== nameLen || u16(offset + 28) !== 0) fail(`${name}: local name length or extra`);
    const localName = zip.subarray(offset + 30, offset + 30 + nameLen);
    if (localName.some((b, j) => b !== nameBytes[j])) fail(`${name}: local name differs`);
    const dataAt = offset + 30 + nameLen;
    const data = zip.slice(dataAt, dataAt + usize);
    let next = dataAt + usize;
    if (flags & 8) {
      if (u32(offset + 14) || u32(offset + 18) || u32(offset + 22)) fail(`${name}: local CRC/sizes not zero`);
      if (u32(next) !== 0x08074b50) fail(`${name}: no descriptor signature`);
      if (u32(next + 4) !== crc || u32(next + 8) !== csize || u32(next + 12) !== usize)
        fail(`${name}: descriptor differs from central`);
      next += 16;
    }
    if (crc32(data) >>> 0 !== crc) fail(`${name}: CRC mismatch`);
    expectLocal = next;
    out.push({ name, data, flags, method, time, date, crc, offset });
  }
  if (expectLocal !== dirAt) fail('gap before the central directory');
  return out;
}

/** Byte equality across realms (jsdom's and Node's typed arrays don't deep-equal each other). */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
