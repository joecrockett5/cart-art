import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtKind } from '../render/api';
import { openCartArtDb } from '../store/schema';
import type { CartView, LabelState, System } from '../types';
import { rom, view } from '../export/fixtures.testing';
import { IMAGE_PATH } from '../net';
import { dbArtCache } from './cache';
import {
  FRESH_MS,
  LOST_MESSAGE,
  OFF_MESSAGE,
  OFFLINE_MESSAGE,
  blockedMessage,
  createArt,
  indexIdentity,
  type ArtDeps,
} from './client';

const HOST = 'https://art.test/';
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

// ---- a fake art host: routes, a log of requests, and in-flight accounting

type Answer = Response | (() => Response | Promise<Response>);
let routes: Map<string, Answer>;
let requests: { url: string; init: RequestInit }[];
let inFlight: number;
let peak: number;
let delay: () => Promise<void>;

function respond(url: string): Promise<Response> {
  const a = routes.get(url);
  if (a === undefined) return Promise.resolve(new Response('not found', { status: 404 }));
  return Promise.resolve(typeof a === 'function' ? a() : a.clone());
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  routes = new Map();
  requests = [];
  inFlight = 0;
  peak = 0;
  delay = async () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await delay();
        init.signal?.throwIfAborted();
        return await respond(url);
      } finally {
        inFlight--;
      }
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function serveIndex(index: unknown, etag: string | null = '"v1"') {
  const body = JSON.stringify(index);
  routes.set(`${HOST}index.json`, () => {
    const req = requests.at(-1)!;
    const inm = (req.init.headers as Record<string, string>)['If-None-Match'];
    if (etag && inm === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
    return new Response(body, { headers: etag ? { ETag: etag } : {} });
  });
}
const image = (bytes: string) => new Response(enc(bytes), { headers: { 'Content-Type': 'image/webp' } });

function entry(sys: System, crc: string, real = true, logo = true, extra: object = {}) {
  return {
    ...(real ? { 'support-texture': `${sys}/support-texture/${crc}.png` } : {}),
    ...(logo ? { wheel: `${sys}/wheel/${crc}.png` } : {}),
    ...extra,
  };
}

// ---- fakes for the app's other modules

function makeDeps(over: Partial<ArtDeps> = {}) {
  let n = 0;
  const blobs = new Map<string, Uint8Array>();
  const labels = new Map<string, LabelState>();
  const crcs = new Map<string, string>();
  const made: { image: string; system: System; art: ArtKind }[] = [];
  let clock = 1_000_000;
  const deps: ArtDeps = {
    store: {
      putBlob: vi.fn(async (bytes: Uint8Array) => {
        const ref = `blob${++n}`;
        blobs.set(ref, bytes);
        return ref;
      }),
      setLabel: vi.fn(async (_lib: string, id: string, label: LabelState | undefined) => {
        labels.set(id, label!);
        return undefined as unknown as CartView;
      }),
    },
    render: {
      labelFromArt: vi.fn(async (img: Uint8Array, system: System, art: ArtKind) => {
        const text = dec(img);
        if (text.startsWith('undecodable')) throw new Error('not an image');
        made.push({ image: text, system, art });
        return enc(`label(${art.kind}):${text}`);
      }),
    },
    ingest: {
      crcOf: vi.fn(async (_lib: string, id: string) => {
        const c = crcs.get(id);
        if (!c) throw new Error('unreadable');
        return c;
      }),
    },
    artHost: () => HOST,
    now: () => clock,
    online: () => true,
    ...over,
  };
  return {
    deps,
    blobs,
    labels,
    crcs,
    made,
    advance: (ms: number) => (clock += ms),
    cache: dbArtCache(() => openCartArtDb()),
  };
}

const cart = (sys: System, stem: string, crc: string | undefined, label?: LabelState): CartView =>
  view(rom(sys, stem, crc ? { crc } : {}), label);

const noProgress = () => {};

describe('status and settings', () => {
  it("is off when no host is set, and won't fetch", async () => {
    const { deps } = makeDeps({ artHost: () => '' });
    const art = createArt(deps);
    expect(art.status()).toEqual({ state: 'off' });
    await expect(art.fetchMissing('SD', [cart('GB', 'A', '00000001')], noProgress)).rejects.toThrow(
      OFF_MESSAGE,
    );
    await expect(art.fetchLabel('SD', rom('GB', 'A', { crc: '00000001' }))).rejects.toThrow(OFF_MESSAGE);
    expect(requests).toEqual([]);
  });

  it('setHost switches the host and notifies subscribers, including back to off', () => {
    const { deps } = makeDeps({ artHost: () => '' });
    const art = createArt(deps);
    const seen: string[] = [];
    art.subscribe((s) => seen.push(s.state));
    art.setHost('https://art.example.test/');
    expect(art.status()).toMatchObject({ state: 'untested' });
    art.setHost('');
    expect(art.status()).toEqual({ state: 'off' });
    expect(seen).toEqual(['untested', 'off']);
    expect(requests).toEqual([]);
  });

  it('is untested until the index is read, then ready with the number of CRCs', async () => {
    serveIndex({ '00000001': entry('GB', '00000001'), '00000002': entry('GB', '00000002') });
    const { deps } = makeDeps();
    const art = createArt(deps);
    const seen: unknown[] = [];
    art.subscribe((s) => seen.push(s));
    expect(art.status()).toEqual({ state: 'untested', host: HOST });
    expect(await art.test('https://art.test')).toEqual({ state: 'ready', host: HOST, carts: 2 });
    expect(seen).toEqual([{ state: 'ready', host: HOST, carts: 2 }]);
    expect(requests[0]!.init).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
  });

  it('says why the index is unavailable', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    const online = makeDeps();
    expect(await createArt(online.deps).test(HOST)).toEqual({
      state: 'unavailable',
      host: HOST,
      message: blockedMessage(HOST),
    });
    expect(blockedMessage(HOST)).toBe(
      "Online labels are unavailable: https://art.test/ can't be read from this page. It may be down, or it may " +
        'not allow other sites; then set a proxy in Settings.',
    );
    const offline = makeDeps({ online: () => false });
    expect(await createArt(offline.deps).test(HOST)).toMatchObject({ message: OFFLINE_MESSAGE });
  });

  it('refuses an address that is not https', async () => {
    const { deps } = makeDeps({ artHost: () => 'http://art.test' });
    const art = createArt(deps);
    expect(art.status()).toMatchObject({ state: 'unavailable' });
    expect(await art.test('ftp://x')).toMatchObject({ state: 'unavailable' });
    expect(requests).toEqual([]);
  });
});

describe('index cache', () => {
  it('stores the index with its ETag, and revalidates it with If-None-Match next session (304)', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const a = makeDeps();
    await createArt(a.deps).test(HOST);
    const rec = (await a.cache.getIndex(HOST))!;
    expect(rec).toMatchObject({ host: HOST, etag: '"v1"', identity: 'etag "v1"', checkedAt: 1_000_000 });

    a.advance(60_000);
    const b = createArt(a.deps);
    expect(await b.test(HOST)).toEqual({ state: 'ready', host: HOST, carts: 1 });
    expect(requests[1]!.init.headers).toEqual({ 'If-None-Match': '"v1"' });
    const after = (await a.cache.getIndex(HOST))!;
    expect(after.checkedAt).toBe(1_060_000);
    expect(after.fetchedAt).toBe(1_000_000);
  });

  it('reads the index once per session', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const { deps } = makeDeps();
    const art = createArt(deps);
    await art.fetchLabel('SD', rom('GB', 'A', { crc: '00000001' }));
    await art.fetchLabel('SD', rom('GB', 'A', { crc: '00000001' }));
    expect(requests.filter((r) => r.url.endsWith('index.json'))).toHaveLength(1);
  });

  it('falls back to the cached index when the host is away', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const a = makeDeps();
    await createArt(a.deps).test(HOST);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'));
    routes.set(`${HOST}GB/support-texture/00000001.webp`, image('real-1'));
    const art = createArt(a.deps);
    expect(await art.fetchLabel('SD', rom('GB', 'A', { crc: '00000001' }))).toMatchObject({ kind: 'real' });
    expect(art.status()).toMatchObject({ state: 'unavailable' });
  });

  it('a 304 with nothing cached is unavailable', async () => {
    routes.set(`${HOST}index.json`, new Response(null, { status: 304 }));
    const { deps } = makeDeps();
    expect(await createArt(deps).test(HOST)).toMatchObject({ state: 'unavailable' });
  });

  it('identity is the ETag, else the CRC of the body', () => {
    expect(indexIdentity('"abc"', enc('{}'))).toBe('etag "abc"');
    expect(indexIdentity(null, enc('123456789'))).toBe('crc cbf43926');
    expect(indexIdentity('', enc('123456789'))).toBe('crc cbf43926');
    expect(indexIdentity('"a\r\nb"', enc('123456789'))).toBe('crc cbf43926');
  });
});

describe('fetchLabel', () => {
  it('tries WebP before the PNG it names', async () => {
    serveIndex({ '0000000A': entry('GBA', '0000000A') });
    routes.set(`${HOST}GBA/support-texture/0000000A.png`, image('png-bytes'));
    const { deps, made, labels } = makeDeps();
    const got = await createArt(deps).fetchLabel('SD', rom('GBA', 'Game', { crc: '0000000a' }));
    expect(got).toEqual({ kind: 'real', png: enc('label(real):png-bytes') });
    expect(requests.map((r) => r.url.slice(HOST.length))).toEqual([
      'index.json',
      'GBA/support-texture/0000000A.webp',
      'GBA/support-texture/0000000A.png',
    ]);
    expect(made).toEqual([{ image: 'png-bytes', system: 'GBA', art: { kind: 'real' } }]);
    expect(labels.size).toBe(0); // previews are not applied
  });

  it('falls back from the real label to the logo, with the look and the stem', async () => {
    const look = { sure: true, ground: '112233', band: { colour: 'AABBCC', edge: 'top', size: 0.25 } };
    serveIndex({ '0000000B': entry('GB', '0000000B', true, true, { look }) });
    routes.set(`${HOST}GB/support-texture/0000000B.webp`, image('undecodable real'));
    routes.set(`${HOST}GB/wheel/0000000B.webp`, image('logo-bytes'));
    const { deps, made } = makeDeps();
    const got = await createArt(deps).fetchLabel('SD', rom('GB', 'Pokémon Red', { crc: '0000000b' }));
    expect(got?.kind).toBe('logo');
    expect(made).toEqual([
      {
        image: 'logo-bytes',
        system: 'GB',
        art: {
          kind: 'logo',
          stem: 'Pokémon Red',
          look: { ground: '112233', band: { colour: 'aabbcc', edge: 'top', size: 0.25 } },
        },
      },
    ]);
  });

  it('asks for the logo first when preferred, and uses ingest for the CRC', async () => {
    serveIndex({ '0000000C': entry('GB', '0000000C') });
    routes.set(`${HOST}GB/wheel/0000000C.webp`, image('logo'));
    const { deps, crcs } = makeDeps();
    crcs.set('GB/Game', '0000000c');
    const got = await createArt(deps).fetchLabel('SD', rom('GB', 'Game'), 'logo');
    expect(got?.kind).toBe('logo');
    expect(deps.ingest.crcOf).toHaveBeenCalledWith('SD', 'GB/Game');
  });

  it('is null for a CRC the index lacks or with no image', async () => {
    serveIndex({ '0000000D': entry('GB', '0000000D') });
    const { deps } = makeDeps();
    const art = createArt(deps);
    expect(await art.fetchLabel('SD', rom('GB', 'X', { crc: '0000000e' }))).toBeNull();
    expect(await art.fetchLabel('SD', rom('GB', 'Y', { crc: '0000000d' }))).toBeNull();
  });

  it('throws the lost message when the host fails mid-way', async () => {
    serveIndex({ '0000000D': entry('GB', '0000000D') });
    routes.set(`${HOST}GB/support-texture/0000000D.webp`, new Response('', { status: 503 }));
    const { deps } = makeDeps();
    await expect(createArt(deps).fetchLabel('SD', rom('GB', 'Y', { crc: '0000000d' }))).rejects.toThrow(
      LOST_MESSAGE,
    );
  });
});

describe('fetchMissing', () => {
  it('fills only carts with no label, a text label or an online one, and never an upload or import', async () => {
    const crcs = ['00000001', '00000002', '00000003', '00000004', '00000005', '00000006'];
    serveIndex(Object.fromEntries(crcs.map((c) => [c, entry('GB', c)])));
    for (const c of crcs) routes.set(`${HOST}GB/support-texture/${c}.webp`, image(`real-${c}`));
    const upload: LabelState = { kind: 'art', origin: 'upload', original: 'u', art: 'u' };
    const imported: LabelState = { kind: 'art', origin: 'sd-import', original: 's', art: 's' };
    const online: LabelState = { kind: 'art', origin: 'online', original: 'o', art: 'o' };
    const views = [
      cart('GB', 'None', '00000001'),
      cart('GB', 'Text', '00000002', { kind: 'text' }),
      cart('GB', 'Online', '00000003', online),
      cart('GB', 'Upload', '00000004', upload),
      cart('GB', 'Imported', '00000005', imported),
      cart('GB', 'Cleared', '00000006', { kind: 'none' }),
    ];
    const { deps, labels, blobs } = makeDeps();
    const progress: unknown[] = [];
    const report = await createArt(deps).fetchMissing('SD', views, (p) => progress.push(p));
    expect(report).toEqual({ applied: 3, missed: 0, skipped: 3 });
    expect([...labels.keys()].sort()).toEqual(['GB/None', 'GB/Online', 'GB/Text']);
    const l = labels.get('GB/None')!;
    expect(l).toEqual({
      kind: 'art',
      origin: 'online',
      original: l.kind === 'art' && l.art,
      art: expect.any(String),
    });
    expect(dec(blobs.get((l as { art: string }).art)!)).toBe('label(real):real-00000001');
    expect(requests.some((r) => /0000000[456]/.test(r.url))).toBe(false);
    expect(progress.at(-1)).toEqual({ done: 3, total: 3 });
  });

  it('keeps at most 4 requests in flight', async () => {
    const crcs = Array.from({ length: 24 }, (_, i) => (i + 1).toString(16).toUpperCase().padStart(8, '0'));
    serveIndex(Object.fromEntries(crcs.map((c) => [c, entry('GBA', c)])));
    // Half have a WebP, half only the PNG (two requests each); the rest of the misses fall through to the logo.
    crcs.forEach((c, i) =>
      routes.set(`${HOST}GBA/support-texture/${c}.${i % 2 ? 'webp' : 'png'}`, image(`real-${c}`)),
    );
    delay = () => new Promise((r) => setTimeout(r, 1));
    const { deps } = makeDeps();
    const report = await createArt(deps).fetchMissing(
      'SD',
      crcs.map((c) => cart('GBA', `Game ${c}`, c.toLowerCase())),
      noProgress,
    );
    expect(report.applied).toBe(24);
    expect(peak).toBe(4);
  });

  it('records misses per index identity and asks nothing within a day when every cart is a known miss', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const views = [cart('GB', 'A', '00000001'), cart('GB', 'B', '00000099')];
    const s = makeDeps();
    expect(await createArt(s.deps).fetchMissing('SD', views, noProgress)).toEqual({
      applied: 0,
      missed: 2,
      skipped: 0,
    });
    expect([...(await s.cache.misses(HOST, 'etag "v1"'))].sort()).toEqual(['00000001', '00000099']);
    const first = requests.length;

    // Same session or a new one within 24 h: nothing is asked at all.
    s.advance(FRESH_MS - 1);
    const progress: unknown[] = [];
    expect(await createArt(s.deps).fetchMissing('SD', views, (p) => progress.push(p))).toMatchObject({
      missed: 2,
    });
    expect(requests.length).toBe(first);
    expect(progress).toEqual([{ done: 2, total: 2 }]);

    // After a day the index is revalidated (304), and known misses still ask no images.
    s.advance(1);
    expect(await createArt(s.deps).fetchMissing('SD', views, noProgress)).toMatchObject({ missed: 2 });
    expect(requests.slice(first).map((r) => r.url)).toEqual([`${HOST}index.json`]);
  });

  it('forgets misses when the index changes', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const s = makeDeps();
    await createArt(s.deps).fetchMissing('SD', [cart('GB', 'A', '00000001')], noProgress);
    expect((await s.cache.misses(HOST, 'etag "v1"')).size).toBe(1);

    serveIndex({ '00000001': entry('GB', '00000001') }, '"v2"');
    routes.set(`${HOST}GB/support-texture/00000001.webp`, image('now-there'));
    s.advance(FRESH_MS);
    const report = await createArt(s.deps).fetchMissing('SD', [cart('GB', 'A', '00000001')], noProgress);
    expect(report).toMatchObject({ applied: 1, missed: 0 });
    expect((await s.cache.misses(HOST, 'etag "v1"')).size).toBe(0);
  });

  it('stops everything when the host is lost, says so once and remembers nothing for that cart', async () => {
    const crcs = Array.from({ length: 12 }, (_, i) => (i + 1).toString(16).padStart(8, '0'));
    serveIndex(Object.fromEntries(crcs.map((c) => [c.toUpperCase(), entry('GB', c.toUpperCase())])));
    routes.set(`${HOST}GB/support-texture/00000001.webp`, new Response('', { status: 503 }));
    const s = makeDeps();
    const report = await createArt(s.deps).fetchMissing(
      'SD',
      crcs.map((c) => cart('GB', `G${c}`, c)),
      noProgress,
    );
    expect(report.lost).toBe(LOST_MESSAGE);
    expect(report.applied).toBe(0);
    // The run stopped: far fewer than the 12 × 4 requests a full run would make.
    expect(requests.length).toBeLessThan(1 + 4 * 4);
    expect(await s.cache.misses(HOST, 'etag "v1"')).not.toContain('00000001');
  });

  it('a lost network (TypeError) on an image stops the run the same way', async () => {
    serveIndex({ '00000001': entry('GB', '00000001') });
    const s = makeDeps();
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/support-texture/')) throw new TypeError('Failed to fetch');
      return real(url as string, init!);
    });
    const report = await createArt(s.deps).fetchMissing('SD', [cart('GB', 'A', '00000001')], noProgress);
    expect(report).toEqual({ applied: 0, missed: 0, skipped: 0, lost: LOST_MESSAGE });
    expect((await s.cache.misses(HOST, 'etag "v1"')).size).toBe(0);
  });

  it('reports the unavailable message when the index cannot be read at all', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    const s = makeDeps();
    const report = await createArt(s.deps).fetchMissing('SD', [cart('GB', 'A', '00000001')], noProgress);
    expect(report.lost).toBe(blockedMessage(HOST));
  });

  it('skips a ROM whose CRC cannot be read, without remembering it', async () => {
    serveIndex({});
    const s = makeDeps();
    const report = await createArt(s.deps).fetchMissing('SD', [cart('GB', 'A', undefined)], noProgress);
    expect(report).toEqual({ applied: 0, missed: 1, skipped: 0 });
    expect((await s.cache.misses(HOST, 'etag "v1"')).size).toBe(0);
  });

  it('can be cancelled', async () => {
    const crcs = Array.from({ length: 8 }, (_, i) => (i + 1).toString(16).padStart(8, '0'));
    serveIndex(Object.fromEntries(crcs.map((c) => [c.toUpperCase(), entry('GB', c.toUpperCase())])));
    const ctl = new AbortController();
    const s = makeDeps();
    const run = createArt(s.deps).fetchMissing(
      'SD',
      crcs.map((c) => cart('GB', `G${c}`, c)),
      (p) => {
        if (p.done === 2) ctl.abort(new Error('cancelled'));
      },
      ctl.signal,
    );
    await expect(run).rejects.toThrow('cancelled');
  });

  it('asks only for index.json and label image paths on the configured host', async () => {
    const crcs = ['0000000A', '0000000B'];
    serveIndex({
      ...Object.fromEntries(crcs.map((c) => [c, entry('GBA', c)])),
      'other-game': { wheel: '../../evil.png', crcs: ['0000000C'] },
      'abs-game': { wheel: 'https://evil.test/GB/wheel/0000000D.png', crcs: ['0000000D'] },
    });
    const s = makeDeps();
    await createArt(s.deps).fetchMissing(
      'SD',
      ['0000000a', '0000000b', '0000000c', '0000000d'].map((c) => cart('GBA', c, c)),
      noProgress,
    );
    for (const { url, init } of requests) {
      expect(url.startsWith(HOST)).toBe(true);
      const path = url.slice(HOST.length);
      expect(path === 'index.json' || IMAGE_PATH.test(path)).toBe(true);
      expect(init.credentials).toBe('omit');
    }
  });
});
