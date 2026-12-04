// Synthetic folder trees and throwaway databases for ingest and store tests. No real ROMs, no real files.

import { dirFromFiles } from '../ingest/source';
import type { SourceDir, SourceFile } from '../ingest/source';
import { openCartArtDb } from '../store/schema';
import type { CartArtDb } from '../store/schema';
import { romFile } from './roms';

let dbCount = 0;

/** A new, empty database with a unique name (fake-indexeddb, in memory). */
export function freshDbName(): string {
  return `cart-art-test-${dbCount++}`;
}
export const freshDb = (name = freshDbName()): Promise<CartArtDb> => openCartArtDb(name);

export type Entry = Uint8Array | string | { bytes: Uint8Array | string; lastModified: number };

const bytesOf = (b: Uint8Array | string) => (typeof b === 'string' ? new TextEncoder().encode(b) : b);

/** `File`s as `<input webkitdirectory>` would give them for `root` with these relative paths. */
export function filesOf(root: string, entries: Record<string, Entry>): File[] {
  return Object.entries(entries).map(([path, e]) => {
    const rel = `${root}/${path}`;
    if (e instanceof Uint8Array || typeof e === 'string') return romFile(bytesOf(e), rel);
    return romFile(bytesOf(e.bytes), rel, e.lastModified);
  });
}

export const tree = (root: string, entries: Record<string, Entry>): SourceDir =>
  dirFromFiles(filesOf(root, entries));

/** Wrap a tree so that reading the files at `paths` (full paths, with the root) fails, like a vanished file. */
export function failing(dir: SourceDir, paths: ReadonlySet<string>): SourceDir {
  const wrapFile = (f: SourceFile): SourceFile =>
    paths.has(f.path) ? { ...f, file: () => Promise.reject(new DOMException('gone', 'NotFoundError')) } : f;
  return {
    name: dir.name,
    path: dir.path,
    async list() {
      const { dirs, files } = await dir.list();
      return { dirs: dirs.map((d) => failing(d, paths)), files: files.map(wrapFile) };
    },
  };
}

/** Bytes that are not valid UTF-8 (a lone continuation byte). */
export const NOT_UTF8 = new Uint8Array([0x47, 0x42, 0x41, 0x80, 0x0a]);

/**
 * A dropped folder as `DataTransferItem.webkitGetAsEntry()` gives it, for `root` with these relative paths.
 * `readEntries` answers two entries at a time (Chromium gives 100), and listing a folder in `unreadable` (relative
 * paths) fails as Firefox's does for a folder it may not read, such as `.Spotlight-V100` on a Mac's SD card.
 */
export function entryOf(
  root: string,
  entries: Record<string, Entry>,
  unreadable: ReadonlySet<string> = new Set(),
): FileSystemDirectoryEntry {
  type Tree = Map<string, Tree | File>;
  const top: Tree = new Map();
  for (const f of filesOf(root, entries)) {
    const parts = f.webkitRelativePath.split('/').slice(1);
    let node = top;
    for (const seg of parts.slice(0, -1)) {
      let next = node.get(seg);
      if (!(next instanceof Map)) node.set(seg, (next = new Map()));
      node = next;
    }
    node.set(parts[parts.length - 1]!, f);
  }
  for (const u of unreadable) {
    let node = top;
    for (const seg of u.split('/')) {
      let next = node.get(seg);
      if (!(next instanceof Map)) node.set(seg, (next = new Map()));
      node = next;
    }
  }
  const dirEntry = (name: string, rel: string, node: Tree): FileSystemDirectoryEntry =>
    ({
      name,
      isDirectory: true,
      isFile: false,
      createReader() {
        const all = [...node].map(([n, v]) => {
          const r = rel ? `${rel}/${n}` : n;
          return v instanceof Map
            ? dirEntry(n, r, v)
            : ({
                name: n,
                isDirectory: false,
                isFile: true,
                file: (ok: (f: File) => void) => ok(v),
              } as unknown);
        });
        let at = 0;
        return {
          readEntries(ok: (e: unknown[]) => void, err: (e: unknown) => void) {
            queueMicrotask(() => {
              if (unreadable.has(rel)) return err(new DOMException('denied', 'NotReadableError'));
              ok(all.slice(at, (at += 2)));
            });
          },
        };
      },
    }) as unknown as FileSystemDirectoryEntry;
  return dirEntry(root, '', top);
}
