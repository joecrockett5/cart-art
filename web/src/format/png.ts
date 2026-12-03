// A structural PNG check for SD-card labels: slot-mini decodes `Labels/<SYS>/<stem>.png` with the `png` crate
// (crates/slot-mini-ui/src/art.rs `decode_png_bytes`) and draws the text label when that fails. Decoding every
// label at import is too slow for the main path, so this walks the chunks instead: the signature, a valid IHDR
// first, chunk CRCs (the `png` crate checks them by default), at least one IDAT, and IEND. A file that fails is
// one the device can't show either. (A file that passes can still hold a broken deflate stream; the renderer then
// falls back to the text label, as the device does.)

import { crc32 } from './crc32';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** PNG 11.2.2: the bit depths allowed for each colour type. */
const DEPTHS: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

const tag = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

export function isWellFormedPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let first = true;
  let idat = false;
  while (at + 12 <= bytes.length) {
    const len = view.getUint32(at);
    const type = tag(bytes, at + 4);
    const end = at + 12 + len;
    if (len > 0x7fffffff || end > bytes.length || !/^[A-Za-z]{4}$/.test(type)) return false;
    if (crc32(bytes.subarray(at + 4, at + 8 + len)) !== view.getUint32(at + 8 + len)) return false;
    if (first) {
      if (type !== 'IHDR' || len !== 13) return false;
      const w = view.getUint32(at + 8);
      const h = view.getUint32(at + 12);
      const depth = bytes[at + 16]!;
      const colour = bytes[at + 17]!;
      if (w === 0 || h === 0 || w > 0x7fffffff || h > 0x7fffffff) return false;
      if (!DEPTHS[colour]?.includes(depth)) return false;
      if (bytes[at + 18] !== 0 || bytes[at + 19] !== 0 || bytes[at + 20]! > 1) return false;
      first = false;
    } else if (type === 'IHDR') {
      return false;
    } else if (type === 'IDAT') {
      idat = true;
    } else if (type === 'IEND') {
      return idat;
    }
    at = end;
  }
  return false;
}
