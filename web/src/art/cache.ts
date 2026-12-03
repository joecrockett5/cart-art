// The art index cache and the miss memo in IndexedDB (`artIndex`, `artMisses`; docs/ARCHITECTURE.md §7).
// The equivalent of slot-mini's `cache/art/index.json` + `index.etag` and of `labels.memo` (art/jobs.rs:77-114,
// art/memo.rs): misses belong to the index identity they were found under.

import type { ArtIndexRecord, CartArtDb } from '../store/schema';

export interface ArtCache {
  getIndex(host: string): Promise<ArtIndexRecord | undefined>;
  putIndex(record: ArtIndexRecord): Promise<void>;
  /** The host answered for the cached index (304): it is fresh as of `at`. */
  touchIndex(host: string, at: number): Promise<void>;
  /** CRCs (8 lower-case hex) known to have no label under this index. */
  misses(host: string, identity: string): Promise<Set<string>>;
  addMiss(host: string, identity: string, crc: string, at: number): Promise<void>;
  /** Drop every miss of `host` that does not belong to `identity` (`see_index`). */
  keepMisses(host: string, identity: string): Promise<void>;
}

const prefix = (host: string, identity: string) => `${host}|${identity}|`;
/** Ids are `${host}|${identity}|${crc}`, the CRC always 8 characters. */
const belongs = (id: string, p: string) => id.startsWith(p) && id.length === p.length + 8;
const range = (p: string) => IDBKeyRange.bound(p, `${p}￿`);

export function dbArtCache(open: () => Promise<CartArtDb>): ArtCache {
  return {
    async getIndex(host) {
      return (await open()).get('artIndex', host);
    },
    async putIndex(record) {
      await (await open()).put('artIndex', record);
    },
    async touchIndex(host, at) {
      const db = await open();
      const tx = db.transaction('artIndex', 'readwrite');
      const rec = await tx.store.get(host);
      if (rec) await tx.store.put({ ...rec, checkedAt: at });
      await tx.done;
    },
    async misses(host, identity) {
      const p = prefix(host, identity);
      const keys = await (await open()).getAllKeys('artMisses', range(p));
      return new Set(keys.filter((k) => belongs(k, p)).map((k) => k.slice(-8)));
    },
    async addMiss(host, identity, crc, at) {
      await (await open()).put('artMisses', { id: prefix(host, identity) + crc, at });
    },
    async keepMisses(host, identity) {
      const keep = prefix(host, identity);
      const db = await open();
      const tx = db.transaction('artMisses', 'readwrite');
      for (const key of await tx.store.getAllKeys(range(`${host}|`))) {
        if (!belongs(key, keep)) await tx.store.delete(key);
      }
      await tx.done;
    },
  };
}
