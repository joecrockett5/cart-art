// A tiny well-formed PNG (1×1 RGB) that carries a test payload in a private ancillary chunk (`teSt`), so tests can
// tell labels apart by their bytes and still pass the import check (web/src/format/png.ts). Not a real label.

import { crc32 } from '../format/crc32';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** zlib (stored block) of one filter byte and one black RGB pixel. */
const IDAT = [0x78, 0x01, 0x01, 0x04, 0x00, 0xfb, 0xff, 0, 0, 0, 0, 0x00, 0x04, 0x00, 0x01];

function chunk(type: string, data: ArrayLike<number>): number[] {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data as ArrayLike<number>, 4);
  const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return [...be(data.length), ...body, ...be(crc32(body))];
}

/** A well-formed PNG whose `teSt` chunk holds `payload` (a string is UTF-8 encoded). */
export function testPng(payload: string | Uint8Array = ''): Uint8Array {
  const data = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
  return new Uint8Array([
    ...SIGNATURE,
    ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
    ...chunk('teSt', data),
    ...chunk('IDAT', IDAT),
    ...chunk('IEND', []),
  ]);
}

/** The payload of a `testPng`, or null. */
export function testPngPayload(png: Uint8Array): Uint8Array | null {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at + 12 <= png.length;) {
    const len = view.getUint32(at);
    if (String.fromCharCode(...png.subarray(at + 4, at + 8)) === 'teSt')
      return png.subarray(at + 8, at + 8 + len);
    at += 12 + len;
  }
  return null;
}
