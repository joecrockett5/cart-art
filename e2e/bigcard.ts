// A large synthetic SD card for the performance test (e2e/perf.spec.ts): an Onion layout with a mix of GBA, GB and
// GBC ROMs, a few generated labels and a cart_shell.txt. Only the headers are built here (with the builders in
// web/src/test/roms.ts) and shipped to the page; the page fills the rest of each ROM with seeded noise and writes it
// straight into the origin-private file system, so a thousand ROMs cost a few hundred KB of messages, not 100 MB of
// base64. Nothing here is real ROM or label data (.claude/rules/testing.md).

import type { Page } from '@playwright/test';
import { makeGbaRom, makeGbRom } from '../web/src/test/roms';
import { gradientPng } from './sdcard';

/** Bytes of each ROM built here and shipped; the page generates the rest. */
const HEAD = 0x150;

export interface BigCartFile {
  /** Path from the card's root. */
  path: string;
  size: number;
  seed: number;
  /** The first `HEAD` bytes (or fewer, for a tiny file), base64. */
  head: string;
}

export interface BigCard {
  name: string;
  roms: BigCartFile[];
  /** Small files written whole (labels, cart_shell.txt), base64. */
  files: Record<string, string>;
  count: { GBA: number; GB: number; GBC: number };
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/**
 * `n` ROMs: half GBA (128 KiB), a quarter GB and a quarter GBC (64 KiB), with names that sort across the grid,
 * some with brackets, dots and non-ASCII letters; `labels` of them get a generated `Labels/` PNG.
 */
export function makeBigCard(n = 1000, labels = 40): BigCard {
  const name = 'BIGCARD';
  const roms: BigCartFile[] = [];
  const files: Record<string, string> = {};
  const count = { GBA: 0, GB: 0, GBC: 0 };
  const decorations = ['', ' (Synthetic)', ' [!]', ' v1.1', ' (Évolution)', ' - Part 2'];
  for (let i = 0; i < n; i++) {
    const system = i % 4 < 2 ? 'GBA' : i % 4 === 2 ? 'GB' : 'GBC';
    const stem = `${system} Synthetic ${String(i).padStart(4, '0')}${decorations[i % decorations.length]}`;
    const seed = 1000 + i;
    let rom: Uint8Array;
    let size: number;
    let path: string;
    if (system === 'GBA') {
      const code = `Z${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + ((i >> 3) % 26))}E`;
      rom = makeGbaRom({ title: `SYN${i}`, gameCode: code, seed, size: HEAD });
      size = 128 * 1024;
      path = `Roms/GBA/${stem}.gba`;
    } else {
      rom = makeGbRom({
        title: `SYN${i}`,
        cgbFlag: system === 'GBC' ? [0x80, 0xc0][i % 2] : undefined,
        seed,
      });
      size = 64 * 1024;
      path = `Roms/${system}/${stem}.${system.toLowerCase()}`;
    }
    count[system]++;
    roms.push({ path, size, seed, head: b64(rom.subarray(0, HEAD)) });
    if (i < labels * 2 && i % 2 === 0) {
      const sys = system === 'GBA' ? 'GBA' : system;
      const [w, h] = system === 'GBA' ? [240, 124] : [200, 176];
      files[`Labels/${sys}/${stem}.png`] = b64(
        gradientPng(w, h, [(i * 37) % 256, (i * 91) % 256, 160], [200, (i * 53) % 256, (i * 17) % 256]),
      );
    }
  }
  files['Labels/cart_shell.txt'] = b64(
    Buffer.from(
      roms
        .filter((_, i) => i % 50 === 3)
        .map(
          (r) =>
            `${r.path
              .split('/')
              .pop()!
              .replace(/\.[^.]+$/, '')} = rounded 2a6fdb glitter`,
        )
        .join('\n') + '\n',
    ),
  );
  return { name, roms, files, count };
}

/**
 * Writes the card into the page's origin-private file system and makes `showDirectoryPicker` return it (as
 * `installCard` in e2e/sdcard.ts does). Returns the time the writes took, in ms.
 */
export async function installBigCard(page: Page, card: BigCard): Promise<number> {
  return page.evaluate(
    async ({ name, roms, files }) => {
      const t0 = performance.now();
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry(name, { recursive: true }).catch(() => undefined);
      const root = await opfs.getDirectoryHandle(name, { create: true });
      const dirs = new Map<string, Promise<FileSystemDirectoryHandle>>();
      const dirOf = (path: string): Promise<FileSystemDirectoryHandle> => {
        const parent = path.split('/').slice(0, -1).join('/');
        if (!parent) return Promise.resolve(root);
        let d = dirs.get(parent);
        if (!d) {
          d = dirOf(parent).then((p) => p.getDirectoryHandle(parent.split('/').pop()!, { create: true }));
          dirs.set(parent, d);
        }
        return d;
      };
      const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const write = async (path: string, bytes: Uint8Array) => {
        const dir = await dirOf(path);
        const handle = await dir.getFileHandle(path.split('/').pop()!, { create: true });
        const w = await handle.createWritable();
        await w.write(bytes as Uint8Array<ArrayBuffer>);
        await w.close();
      };
      const jobs: (() => Promise<void>)[] = [];
      for (const r of roms) {
        jobs.push(() => {
          const bytes = new Uint8Array(r.size);
          const head = decode(r.head);
          bytes.set(head);
          // xorshift32 noise after the header, seeded per ROM, so every CRC differs.
          let x = (r.seed * 2654435761) >>> 0 || 1;
          for (let i = head.length; i < bytes.length; i++) {
            x ^= x << 13;
            x ^= x >>> 17;
            x ^= x << 5;
            bytes[i] = x & 0xff;
          }
          return write(r.path, bytes);
        });
      }
      for (const [path, data] of Object.entries(files)) jobs.push(() => write(path, decode(data)));
      let next = 0;
      await Promise.all(
        Array.from({ length: 16 }, async () => {
          while (next < jobs.length) await jobs[next++]!();
        }),
      );
      (
        window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
      ).showDirectoryPicker = async () => root;
      return performance.now() - t0;
    },
    { name: card.name, roms: card.roms, files: card.files },
  );
}
