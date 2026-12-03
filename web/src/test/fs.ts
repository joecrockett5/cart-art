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
