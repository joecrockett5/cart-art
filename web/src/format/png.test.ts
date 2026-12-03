import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32 } from './crc32';
import { isWellFormedPng } from './png';
import { testPng } from '../test/png';

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: number[] | Uint8Array): number[] {
  const body = [...type].map((c) => c.charCodeAt(0)).concat([...data]);
  const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return [...be(data.length), ...body, ...be(crc32(Uint8Array.from(body)))];
}

const ihdr = (w: number, h: number, depth = 8, colour = 6, interlace = 0) =>
  chunk('IHDR', [
    ...[w, h].flatMap((n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]),
    depth,
    colour,
    0,
    0,
    interlace,
  ]);
const idat = chunk('IDAT', deflateSync(Buffer.alloc(5)));
const iend = chunk('IEND', []);

describe('isWellFormedPng', () => {
  it('accepts a minimal PNG and the test helper', () => {
    expect(isWellFormedPng(Uint8Array.from([...SIG, ...ihdr(1, 1), ...idat, ...iend]))).toBe(true);
    expect(isWellFormedPng(testPng('label'))).toBe(true);
    // Ancillary chunks and bytes after IEND are fine.
    expect(
      isWellFormedPng(
        Uint8Array.from([...SIG, ...ihdr(1, 1), ...chunk('tEXt', [65, 0, 66]), ...idat, ...iend, 1, 2]),
      ),
    ).toBe(true);
  });

  it.each<[string, number[]]>([
    ['empty', []],
    ['text', [...new TextEncoder().encode('garbage')]],
    ['a signature and junk', [...SIG, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]],
    ['no IDAT', [...SIG, ...ihdr(1, 1), ...iend]],
    ['no IEND (truncated)', [...SIG, ...ihdr(1, 1), ...idat]],
    ['IDAT before IHDR', [...SIG, ...idat, ...ihdr(1, 1), ...iend]],
    ['zero width', [...SIG, ...ihdr(0, 1), ...idat, ...iend]],
    ['a bad bit depth for RGBA', [...SIG, ...ihdr(1, 1, 4, 6), ...idat, ...iend]],
    ['an unknown interlace method', [...SIG, ...ihdr(1, 1, 8, 6, 2), ...idat, ...iend]],
    ['a second IHDR', [...SIG, ...ihdr(1, 1), ...ihdr(1, 1), ...idat, ...iend]],
  ])('rejects %s', (_, bytes) => {
    expect(isWellFormedPng(Uint8Array.from(bytes))).toBe(false);
  });

  it('rejects a chunk whose CRC is wrong', () => {
    const bytes = Uint8Array.from([...SIG, ...ihdr(1, 1), ...idat, ...iend]);
    bytes[8 + 25 + 9] = bytes[8 + 25 + 9]! ^ 0xff; // a byte inside IDAT's data
    expect(isWellFormedPng(bytes)).toBe(false);
  });
});
