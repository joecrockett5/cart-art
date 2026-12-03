// A synthetic SD card for the e2e tests, written to a temp folder at test time: Onion layout, ROMs with valid
// headers (web/src/test/roms.ts), generated label PNGs and a `cart_shell.txt`. Nothing here is real ROM or label
// data (.claude/rules/testing.md).

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { makeGbaRom, makeGbRom } from '../web/src/test/roms';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An RGB PNG with a diagonal gradient from `a` to `b` and a light square in the middle. */
export function gradientPng(width: number, height: number, a: number[], b: number[]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      const inSquare = Math.abs(x - width / 2) < width / 6 && Math.abs(y - height / 2) < height / 6;
      for (let c = 0; c < 3; c++) {
        raw[row + 1 + x * 3 + c] = inSquare ? 240 : Math.round(a[c]! * (1 - t) + b[c]! * t);
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

export interface SdCard {
  /** The folder on disk (its name is the library id). */
  root: string;
  name: string;
  carts: { system: 'GBA' | 'GB' | 'GBC'; stem: string }[];
  /** Every file, path relative to the root, base64. */
  files: Record<string, string>;
}

/** Writes the card and returns where it is. `extra` adds that many plain GBA ROMs (for scale tests). */
export function makeSdCard(extra = 0): SdCard {
  const base = mkdtempSync(join(tmpdir(), 'cart-art-e2e-'));
  const name = 'SDCARD';
  const root = join(base, name);
  const files: Record<string, string> = {};
  const put = (rel: string, bytes: Uint8Array | string) => {
    const path = join(root, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, bytes);
    files[rel] = Buffer.from(bytes).toString('base64');
  };
  const carts: SdCard['carts'] = [];
  const gba = (stem: string, code: string, seed: number) => {
    put(`Roms/GBA/${stem}.gba`, makeGbaRom({ title: stem.slice(0, 12).toUpperCase(), gameCode: code, seed }));
    carts.push({ system: 'GBA', stem });
  };
  const gb = (system: 'GB' | 'GBC', stem: string, seed: number, cgbFlag?: number) => {
    put(`Roms/${system}/${stem}.${system.toLowerCase()}`, makeGbRom({ title: 'SYNTH', cgbFlag, seed }));
    carts.push({ system, stem });
  };

  gba('Alpha Quest (Synthetic)', 'ZAQE', 1);
  gba('Beta Racer [!]', 'ZBRE', 2);
  gba('v1.2.final', 'ZVFE', 3);
  gb('GB', 'Gamma Puzzle (World)', 4);
  gb('GB', 'Delta.Blocks', 5);
  gb('GBC', 'Épsilon Colour', 6, 0xc0);
  gb('GBC', 'Zeta Dual', 7, 0x80);
  for (let i = 0; i < extra; i++) gba(`Bulk ${String(i).padStart(4, '0')}`, 'ZBLK', 100 + i);

  // One SD label per system, and a shell line (the user file over the system file).
  put('Labels/GBA/Alpha Quest (Synthetic).png', gradientPng(240, 124, [30, 60, 160], [120, 20, 90]));
  put('Labels/GB/Gamma Puzzle (World).png', gradientPng(200, 176, [20, 120, 60], [200, 200, 40]));
  put('Labels/cart_shell.txt', '# synthetic\nDelta.Blocks = rounded 2a6fdb glitter\n');
  put('App/slot-mini/data/cart_shell.txt', 'Zeta Dual = notched c0282c solid\n');
  put('Roms/GBA/Imgs/ignored.png', gradientPng(4, 4, [0, 0, 0], [255, 255, 255]));
  put('Roms/GBA/zipped.zip', 'PK');
  return { root, name, carts, files };
}

/**
 * Puts the card in the page's origin-private file system and makes `showDirectoryPicker` return it: a real
 * `FileSystemDirectoryHandle` (storable, reopenable), with Unicode names intact. (Playwright's folder upload for
 * `<input webkitdirectory>` sends empty files for non-ASCII names, so the e2e tests use this path.)
 */
export async function installCard(page: Page, sd: SdCard): Promise<void> {
  await page.evaluate(
    async ({ name, files }) => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry(name, { recursive: true }).catch(() => undefined);
      const root = await opfs.getDirectoryHandle(name, { create: true });
      for (const [rel, b64] of Object.entries(files)) {
        const parts = rel.split('/');
        let dir = root;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const file = await dir.getFileHandle(parts.at(-1)!, { create: true });
        const w = await file.createWritable();
        await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        await w.close();
      }
      (
        window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
      ).showDirectoryPicker = async () => root;
    },
    { name: sd.name, files: sd.files },
  );
}
