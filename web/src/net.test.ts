import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IMAGE_MAX_BYTES,
  NetError,
  NetPolicyError,
  allowedArtUrl,
  artFetch,
  artUrl,
  normaliseArtHost,
  type ArtFetchOptions,
} from './net';

const HOST = 'https://art.example.test/';
const opts = (o: Partial<ArtFetchOptions> = {}): ArtFetchOptions => ({
  host: HOST,
  timeoutMs: 1000,
  maxBytes: 1024,
  ...o,
});

let fetchMock: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{}', { status: 200, headers: { ETag: '"a"' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('normaliseArtHost', () => {
  it.each([
    ['', ''],
    ['   ', ''],
    ['https://art.slot-cfw.fyi', 'https://art.slot-cfw.fyi/'],
    ['https://art.slot-cfw.fyi/', 'https://art.slot-cfw.fyi/'],
    ['  https://ART.slot-cfw.fyi//  ', 'https://art.slot-cfw.fyi/'],
    ['https://proxy.example.workers.dev/art', 'https://proxy.example.workers.dev/art/'],
    ['https://host:8443/a/b///', 'https://host:8443/a/b/'],
    ['http://localhost:8787', 'http://localhost:8787/'],
    ['http://127.0.0.1:8787/', 'http://127.0.0.1:8787/'],
  ])('%j → %j', (input, out) => expect(normaliseArtHost(input)).toBe(out));

  it.each([
    'art.slot-cfw.fyi',
    'http://art.slot-cfw.fyi',
    'ftp://art.slot-cfw.fyi',
    'https://user:pw@art.slot-cfw.fyi',
    'https://art.slot-cfw.fyi/?x=1',
    'https://art.slot-cfw.fyi/?',
    'https://art.slot-cfw.fyi/#a',
    'javascript:alert(1)',
    'data:text/plain,hi',
  ])('refuses %j', (input) => expect(normaliseArtHost(input)).toBeNull());
});

describe('allowed URLs', () => {
  it('builds only index and label image paths', () => {
    expect(artUrl(HOST, 'index.json')).toBe(`${HOST}index.json`);
    expect(artUrl(HOST, 'GBA/support-texture/0123ABCD.webp')).toBe(
      `${HOST}GBA/support-texture/0123ABCD.webp`,
    );
    expect(artUrl(HOST, 'GB/wheel/tetris-dx.png')).toBe(`${HOST}GB/wheel/tetris-dx.png`);
    for (const p of [
      'index.json?x',
      'NDS/support-texture/0123ABCD.png',
      'GBA/box-3D/0123ABCD.png',
      'GBA/support-texture/../index.json',
      'GBA/support-texture/0123abcd%2F.png',
      '/index.json',
      'roms/Game.gba',
    ]) {
      expect(artUrl(HOST, p)).toBeNull();
    }
  });

  it('refuses other hosts, look-alikes and unnormalised hosts', () => {
    expect(allowedArtUrl(HOST, `${HOST}index.json`)).toBe(true);
    expect(allowedArtUrl(HOST, 'https://evil.test/index.json')).toBe(false);
    expect(allowedArtUrl(HOST, 'https://art.example.test.evil.test/index.json')).toBe(false);
    expect(allowedArtUrl('https://art.example.test', 'https://art.example.test/index.json')).toBe(false);
    expect(allowedArtUrl('', 'index.json')).toBe(false);
    expect(allowedArtUrl('https://p.test/art/', 'https://p.test/index.json')).toBe(false);
  });
});

describe('artFetch', () => {
  it('refuses a request outside the configured host without touching the network', async () => {
    await expect(artFetch('https://evil.test/index.json', opts())).rejects.toBeInstanceOf(NetPolicyError);
    await expect(artFetch(`${HOST}secret.txt`, opts())).rejects.toBeInstanceOf(NetPolicyError);
    await expect(artFetch(`${HOST}index.json`, opts({ host: 'https://other.test/' }))).rejects.toBeInstanceOf(
      NetPolicyError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends no credentials, no referrer, no redirects and only If-None-Match', async () => {
    const res = await artFetch(`${HOST}index.json`, opts({ etag: '"old"', cache: 'no-store' }));
    expect(res.status).toBe(200);
    expect(res.etag).toBe('"a"');
    expect(new TextDecoder().decode(res.body)).toBe('{}');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${HOST}index.json`);
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      mode: 'cors',
      redirect: 'manual',
      cache: 'no-store',
      headers: { 'If-None-Match': '"old"' },
    });
    await artFetch(`${HOST}GBA/wheel/0123ABCD.webp`, opts());
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ cache: 'default', headers: {} });
  });

  it('returns 304 with an empty body', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 304, headers: { ETag: '"a"' } }));
    const res = await artFetch(`${HOST}index.json`, opts({ etag: '"a"' }));
    expect(res).toMatchObject({ status: 304, etag: '"a"' });
    expect(res.body.byteLength).toBe(0);
  });

  it.each([408, 429, 500, 502, 503, 504])('%i is lost', async (status) => {
    fetchMock.mockResolvedValue(new Response('x', { status }));
    await expect(artFetch(`${HOST}index.json`, opts())).rejects.toMatchObject({ kind: 'lost', status });
  });

  it.each([400, 403, 404, 410])('%i is refused', async (status) => {
    fetchMock.mockResolvedValue(new Response('x', { status }));
    await expect(artFetch(`${HOST}index.json`, opts())).rejects.toMatchObject({ kind: 'refused', status });
  });

  it('a network error is lost', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const e = await artFetch(`${HOST}index.json`, opts()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NetError);
    expect(e).toMatchObject({ kind: 'lost' });
  });

  it('a timeout is lost', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    const p = artFetch(`${HOST}index.json`, opts({ timeoutMs: 15_000 })).catch((x: unknown) => x);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await p).toMatchObject({ kind: 'lost', message: 'the art host took too long to answer' });
  });

  it("the caller's abort is passed through, not turned into lost", async () => {
    const ctl = new AbortController();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    const p = artFetch(`${HOST}index.json`, opts({ signal: ctl.signal })).catch((x: unknown) => x);
    const reason = new Error('stop');
    ctl.abort(reason);
    expect(await p).toBe(reason);
  });

  it('refuses a declared or streamed body over the cap', async () => {
    fetchMock.mockResolvedValue(
      new Response('x', { status: 200, headers: { 'Content-Length': String(IMAGE_MAX_BYTES + 1) } }),
    );
    await expect(
      artFetch(`${HOST}GBA/wheel/0123ABCD.webp`, opts({ maxBytes: IMAGE_MAX_BYTES })),
    ).rejects.toMatchObject({ kind: 'refused' });
    fetchMock.mockResolvedValue(new Response(new Uint8Array(1025), { status: 200 }));
    await expect(artFetch(`${HOST}index.json`, opts({ maxBytes: 1024 }))).rejects.toMatchObject({
      kind: 'refused',
    });
    fetchMock.mockResolvedValue(new Response(new Uint8Array(1024), { status: 200 }));
    expect((await artFetch(`${HOST}index.json`, opts({ maxBytes: 1024 }))).body.byteLength).toBe(1024);
  });

  it('a body cut off mid-stream is lost', async () => {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ === 0) c.enqueue(new Uint8Array(4));
        else c.error(new TypeError('network error'));
      },
    });
    fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
    await expect(artFetch(`${HOST}index.json`, opts())).rejects.toMatchObject({ kind: 'lost' });
  });
});
