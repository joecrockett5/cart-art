import { describe, expect, it } from 'vitest';
import { CRC32_INIT, crc32, crc32Digest, crc32Update, crcHex } from './crc32';

// Vectors: docs/research/03-file-formats.md §7.8.
const ascii = (s: string) => new TextEncoder().encode(s);
const ramp = new Uint8Array(256 * 1024).map((_, i) => i & 0xff);
const ffThenZero = new Uint8Array(0x10001).fill(0xff);
ffThenZero[0x10000] = 0;

describe('crc32', () => {
  it.each([
    ['empty', new Uint8Array(0), '00000000'],
    ['123456789', ascii('123456789'), 'cbf43926'],
    ['0x150 zeros', new Uint8Array(0x150), '2d28a891'],
    ['ramp 256 KiB', ramp, 'c790bff6'],
    ['0x10000 x ff then 00', ffThenZero, '43b82864'],
  ])('%s', (_, bytes, want) => {
    expect(crcHex(crc32(bytes))).toBe(want);
  });

  it.each([1, 3, 7, 4096, 65536, 65537])('is independent of chunk size %i', (size) => {
    let s = CRC32_INIT;
    for (let i = 0; i < ffThenZero.length; i += size) s = crc32Update(s, ffThenZero.subarray(i, i + size));
    expect(crcHex(crc32Digest(s))).toBe('43b82864');
  });
});
