// A small in-memory stand-in for the Workers Cache API, for running the proxy on Node (`node.ts`). It keeps what
// `handle.ts` puts for as long as the stored `s-maxage` says, drops the least recently used entries past its size
// caps, and forgets everything when the process stops.

import type { CacheLike } from './handle.ts';

export interface MemoryCacheOptions {
  /** Total body bytes kept. Default 64 MiB (the index is about 2.3 MB today, a label about 22 KB). */
  maxBytes?: number;
  /** Entries kept. Default 10,000. */
  maxEntries?: number;
  now?: () => number;
}

interface Entry {
  status: number;
  headers: [string, string][];
  body: Uint8Array<ArrayBuffer>;
  expires: number;
}

/** Seconds from `s-maxage` in a Cache-Control value, or 0 when there is none. */
export function sMaxAge(cacheControl: string | null): number {
  const m = /(?:^|,)\s*s-maxage\s*=\s*(\d+)\s*(?:,|$)/i.exec(cacheControl ?? '');
  return m ? Number(m[1]) : 0;
}

export function memoryCache(opts: MemoryCacheOptions = {}): CacheLike & { size(): number } {
  const maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
  const maxEntries = opts.maxEntries ?? 10_000;
  const now = opts.now ?? Date.now;
  // A Map iterates in insertion order, so re-inserting on every hit keeps the least recently used first.
  const store = new Map<string, Entry>();
  let bytes = 0;

  const drop = (key: string) => {
    const e = store.get(key);
    if (!e) return;
    bytes -= e.body.byteLength;
    store.delete(key);
  };

  return {
    size: () => store.size,
    async match(req) {
      const e = store.get(req.url);
      if (!e) return undefined;
      if (e.expires <= now()) {
        drop(req.url);
        return undefined;
      }
      store.delete(req.url);
      store.set(req.url, e);
      return new Response(e.body.slice(), { status: e.status, headers: e.headers });
    },
    async put(req, res) {
      const ttl = sMaxAge(res.headers.get('Cache-Control'));
      const body = new Uint8Array(await res.arrayBuffer());
      drop(req.url);
      if (ttl <= 0 || body.byteLength > maxBytes) return;
      store.set(req.url, {
        status: res.status,
        headers: [...res.headers],
        body,
        expires: now() + ttl * 1000,
      });
      bytes += body.byteLength;
      for (const key of store.keys()) {
        if (bytes <= maxBytes && store.size <= maxEntries) break;
        drop(key);
      }
    },
  };
}
