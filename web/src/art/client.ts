// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini/src/art/jobs.rs (identity, load, other, path_of, got, image, label_for, fetch_missing_with)
//   and crates/slot-mini/src/art/memo.rs (FRESH_SECS, fresh, see_index)
// Changes: TypeScript for the browser. Requests go through `web/src/net.ts` (one allowed host, no credentials,
//   timeouts, size caps) and a shared limiter of 4 in flight instead of one sequential thread; the index cache and
//   the miss memo live in IndexedDB (`artIndex`, `artMisses`) instead of `App/slot-mini/cache/art`; the index is
//   revalidated at most once per page session; labels are made by the ported Rust through `RenderApi.labelFromArt`
//   and stored as label edits (origin `online`) instead of files; the "never replace" rule of `write_new` becomes
//   "never replace an uploaded or imported label in bulk"; the user-facing messages are docs/research/04 §5.2/§5.4.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

import type { ArtKind, RenderApi } from '../render/api';
import type {
  ArtApi,
  ArtStatus,
  ExportProgress,
  FetchMissingReport,
  FetchedLabel,
  IngestApi,
  StoreApi,
} from '../services';
import { openCartArtDb, type ArtIndexRecord, type CartArtDb, type LibraryId } from '../store/schema';
import type { CartView, LabelState, RomInfo } from '../types';
import { crc32, crcHex } from '../format/crc32';
import {
  IMAGE_MAX_BYTES,
  IMAGE_TIMEOUT_MS,
  INDEX_MAX_BYTES,
  INDEX_PATH,
  INDEX_TIMEOUT_MS,
  NetError,
  allowedArtUrl,
  artFetch,
  normaliseArtHost,
} from '../net';
import { dbArtCache, type ArtCache } from './cache';
import { parseIndex, type ArtEntry, type ArtIndex } from './index';
import { limiter } from './limiter';

/** memo.rs `FRESH_SECS`: a checked index is trusted this long while every cart left is a known miss. */
export const FRESH_MS = 24 * 60 * 60 * 1000;
export const IN_FLIGHT = 4;

export const OFF_MESSAGE = 'Online labels are off: set an art host in Settings.';
export const INVALID_MESSAGE = 'Online labels are unavailable: the art host must be an https:// address.';
export const OFFLINE_MESSAGE = "Online labels are unavailable: you're offline.";
export const LOST_MESSAGE = "Couldn't reach the art host; try again later.";
// The browser can't tell a host that is down from one that doesn't allow other sites (CORS): both are a failed
// fetch. So the message names both.
export const blockedMessage = (host: string): string =>
  `Online labels are unavailable: ${host} can't be read from this page. It may be down, or it may not allow ` +
  'other sites; then set a proxy in Settings.';

export interface ArtDeps {
  store: Pick<StoreApi, 'putBlob' | 'setLabel'>;
  render: Pick<RenderApi, 'labelFromArt'>;
  ingest: Pick<IngestApi, 'crcOf'>;
  /** The art host setting (`Settings.artHost`), read on every call. */
  artHost: () => string;
  /** Defaults to the app's IndexedDB. */
  db?: () => Promise<CartArtDb>;
  cache?: ArtCache;
  now?: () => number;
  /** `navigator.onLine`, for the unavailable message only. */
  online?: () => boolean;
}

interface Loaded {
  index: ArtIndex;
  identity: string;
  /** The host answered for this index just now (not a cached stand-in). */
  answered: boolean;
}

/** A lost request: the network went, or the host is in trouble. The run stops and nothing is remembered. */
class Lost extends Error {}

/** jobs.rs `identity`: the ETag, or the CRC32 of the body when there is no usable one. */
export function indexIdentity(etag: string | null | undefined, body: Uint8Array): string {
  return etag && !/[\r\n]/.test(etag) ? `etag ${etag}` : `crc ${crcHex(crc32(body))}`;
}

/** Bulk fetches fill only carts with no label edit, a text label or an earlier online label (services.ts); a
 * cleared well ("none") is the user's choice and an uploaded or imported label is theirs, so both are left alone. */
export function bulkFillable(label: LabelState | undefined): boolean {
  return !label || label.kind === 'text' || (label.kind === 'art' && label.origin === 'online');
}

const crcNumber = (crc: string) => parseInt(crc, 16) >>> 0;

function decodeStrict(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function createArt(deps: ArtDeps): ArtApi {
  let dbPromise: Promise<CartArtDb> | undefined;
  const cache = deps.cache ?? dbArtCache(deps.db ?? (() => (dbPromise ??= openCartArtDb())));
  const now = deps.now ?? Date.now;
  const online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const limit = limiter(IN_FLIGHT);
  const statuses = new Map<string, ArtStatus>();
  const sessions = new Map<string, Loaded>();
  const parsed = new Map<string, { identity: string; index: ArtIndex }>();
  const loading = new Map<string, Promise<Loaded | null>>();
  const listeners = new Set<(s: ArtStatus) => void>();

  let hostOverride: string | undefined;
  const hostSetting = () => hostOverride ?? deps.artHost();
  const current = () => normaliseArtHost(hostSetting());

  function status(): ArtStatus {
    const host = current();
    if (host === '') return { state: 'off' };
    if (host === null) return { state: 'unavailable', host: hostSetting().trim(), message: INVALID_MESSAGE };
    return statuses.get(host) ?? { state: 'untested', host };
  }

  function setStatus(host: string, s: ArtStatus): void {
    statuses.set(host, s);
    const shown = status();
    for (const l of listeners) l(shown);
  }

  function requireHost(): string {
    const host = current();
    if (host === '') throw new Error(OFF_MESSAGE);
    if (host === null) throw new Error(INVALID_MESSAGE);
    return host;
  }

  function cachedIndex(rec: ArtIndexRecord): ArtIndex | null {
    const hit = parsed.get(rec.host);
    if (hit && hit.identity === rec.identity) return hit.index;
    const index = parseIndex(rec.body);
    if (index) parsed.set(rec.host, { identity: rec.identity, index });
    return index;
  }

  /** jobs.rs `load`: the host's index when it changed (ETag), the cached one when not or when the host is away. */
  function loadIndex(host: string, force: boolean, signal?: AbortSignal): Promise<Loaded | null> {
    const known = sessions.get(host);
    if (known && !force) return Promise.resolve(known);
    const running = loading.get(host);
    if (running) return running;
    const job = (async (): Promise<Loaded | null> => {
      const rec = await cache.getIndex(host);
      const cachedIdx = rec ? cachedIndex(rec) : null;
      const cached: Loaded | null =
        rec && cachedIdx ? { index: cachedIdx, identity: rec.identity, answered: false } : null;
      const fallback = (): Loaded | null => {
        setStatus(host, {
          state: 'unavailable',
          host,
          message: online() ? blockedMessage(host) : OFFLINE_MESSAGE,
        });
        return cached;
      };
      let res;
      try {
        res = await artFetch(host + INDEX_PATH, {
          host,
          timeoutMs: INDEX_TIMEOUT_MS,
          maxBytes: INDEX_MAX_BYTES,
          etag: cached ? rec?.etag : undefined,
          cache: 'no-store',
          signal,
        });
      } catch (e) {
        if (signal?.aborted) throw e;
        return fallback();
      }
      let loaded: Loaded;
      if (res.status === 304) {
        if (!cached) return fallback();
        await cache.touchIndex(host, now());
        loaded = { ...cached, answered: true };
      } else {
        const text = decodeStrict(res.body);
        const index = text === null ? null : parseIndex(text);
        if (!index || text === null) return fallback();
        const identity = indexIdentity(res.etag, res.body);
        const at = now();
        const record: ArtIndexRecord = { host, identity, fetchedAt: at, checkedAt: at, body: text };
        if (res.etag) record.etag = res.etag;
        await cache.putIndex(record);
        await cache.keepMisses(host, identity);
        parsed.set(host, { identity, index });
        loaded = { index, identity, answered: true };
      }
      sessions.set(host, loaded);
      setStatus(host, { state: 'ready', host, carts: loaded.index.size });
      return loaded;
    })().finally(() => loading.delete(host));
    loading.set(host, job);
    return job;
  }

  /** jobs.rs `got`: the bytes, null for "not there", `Lost` when the host can't be reached. */
  async function got(host: string, url: string, signal: AbortSignal | undefined): Promise<Uint8Array | null> {
    if (!allowedArtUrl(host, url)) return null;
    try {
      const res = await limit(() =>
        artFetch(url, { host, timeoutMs: IMAGE_TIMEOUT_MS, maxBytes: IMAGE_MAX_BYTES, signal }),
      );
      return res.body;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (e instanceof NetError) {
        if (e.kind === 'lost') throw new Lost(e.message);
        return null;
      }
      throw e;
    }
  }

  /** jobs.rs `image`: the `.webp` beside a `.png` path first, then the path as named. */
  async function image(host: string, path: string, signal?: AbortSignal): Promise<Uint8Array | null> {
    if (path.endsWith('.png')) {
      const webp = await got(host, `${host}${path.slice(0, -4)}.webp`, signal);
      if (webp) return webp;
    }
    return got(host, host + path, signal);
  }

  /** jobs.rs `label_for`: the wanted kind, else the other; a kind without a path, bytes or a decode is skipped. */
  async function labelFor(
    host: string,
    rom: RomInfo,
    kind: 'real' | 'logo',
    entry: ArtEntry,
    signal?: AbortSignal,
  ): Promise<FetchedLabel | null> {
    for (const k of [kind, kind === 'real' ? 'logo' : 'real'] as const) {
      const path = k === 'real' ? entry.real : entry.logo;
      if (path === undefined) continue;
      const bytes = await image(host, path, signal);
      if (!bytes) continue;
      const art: ArtKind =
        k === 'real' ? { kind: 'real' } : { kind: 'logo', stem: rom.stem, look: entry.look };
      try {
        return { png: await deps.render.labelFromArt(bytes, rom.system, art), kind: k };
      } catch {
        signal?.throwIfAborted();
      }
    }
    return null;
  }

  function unavailable(host: string): string {
    const s = statuses.get(host);
    return s?.state === 'unavailable' ? s.message : LOST_MESSAGE;
  }

  return {
    status,

    setHost(host) {
      hostOverride = host;
      const shown = status();
      for (const l of listeners) l(shown);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async test(input) {
      const host = normaliseArtHost(input);
      if (host === '') return { state: 'off' };
      if (host === null) return { state: 'unavailable', host: input.trim(), message: INVALID_MESSAGE };
      await loadIndex(host, true);
      return statuses.get(host)!;
    },

    async fetchLabel(library: LibraryId, rom: RomInfo, prefer: 'real' | 'logo' = 'real') {
      const host = requireHost();
      const crc = rom.crc ?? (await deps.ingest.crcOf(library, rom.id));
      const loaded = await loadIndex(host, false);
      if (!loaded) throw new Error(unavailable(host));
      const entry = loaded.index.get(crcNumber(crc));
      if (!entry) return null;
      try {
        return await labelFor(host, rom, prefer, entry);
      } catch (e) {
        if (e instanceof Lost) throw new Error(LOST_MESSAGE, { cause: e });
        throw e;
      }
    },

    async fetchMissing(
      library: LibraryId,
      views: CartView[],
      onProgress: (p: ExportProgress) => void,
      signal?: AbortSignal,
    ): Promise<FetchMissingReport> {
      const host = requireHost();
      signal?.throwIfAborted();
      const wanted = views.filter((v) => bulkFillable(v.label));
      const report: FetchMissingReport = { applied: 0, missed: 0, skipped: views.length - wanted.length };
      const total = wanted.length;
      let done = 0;
      const tick = () => onProgress({ done: ++done, total });
      if (total === 0) return report;

      // ROM checksums; a ROM that can't be read is never asked about.
      const crcs = new Map<string, string>();
      for (const v of wanted) {
        try {
          crcs.set(v.rom.id, (v.rom.crc ?? (await deps.ingest.crcOf(library, v.rom.id))).toLowerCase());
        } catch {
          // left out: counted as missed below, not remembered
        }
        signal?.throwIfAborted();
      }

      // jobs.rs:402-404: every cart a known miss and the index checked within a day → ask nothing.
      const rec = await cache.getIndex(host);
      const t = now();
      if (rec && t >= rec.checkedAt && t - rec.checkedAt < FRESH_MS && crcs.size === total) {
        const known = await cache.misses(host, rec.identity);
        if ([...crcs.values()].every((c) => known.has(c))) {
          report.missed = total;
          onProgress({ done: total, total });
          return report;
        }
      }

      const loaded = await loadIndex(host, false, signal);
      if (!loaded) return { ...report, lost: unavailable(host) };
      const known = await cache.misses(host, loaded.identity);

      const run = new AbortController();
      const onAbort = () => run.abort(signal?.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      let lost = false;
      let next = 0;

      const one = async (v: CartView): Promise<void> => {
        const crc = crcs.get(v.rom.id);
        if (crc === undefined || known.has(crc)) {
          report.missed++;
          return tick();
        }
        const entry = loaded.index.get(crcNumber(crc));
        let found: FetchedLabel | null;
        try {
          found = entry ? await labelFor(host, v.rom, 'real', entry, run.signal) : null;
        } catch (e) {
          if (e instanceof Lost) {
            // The network went: this cart is no miss, and what was learned before it still holds (jobs.rs:436-441).
            lost = true;
            run.abort();
            return;
          }
          if (run.signal.aborted) return;
          throw e;
        }
        if (!found) {
          report.missed++;
          known.add(crc);
          await cache.addMiss(host, loaded.identity, crc, now());
          return tick();
        }
        const ref = await deps.store.putBlob(found.png, 'image/png');
        await deps.store.setLabel(library, v.rom.id, {
          kind: 'art',
          origin: 'online',
          original: ref,
          art: ref,
        });
        report.applied++;
        tick();
      };

      const lane = async () => {
        while (next < wanted.length && !run.signal.aborted) {
          try {
            await one(wanted[next++]!);
          } catch (e) {
            run.abort();
            throw e;
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, wanted.length) }, lane));
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
      signal?.throwIfAborted();
      if (lost) report.lost = LOST_MESSAGE;
      return report;
    },
  };
}
