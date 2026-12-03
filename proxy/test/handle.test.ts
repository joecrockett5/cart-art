// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  IMAGE_MAX_BYTES,
  UPSTREAM,
  allowedOrigins,
  etagMatches,
  handle,
  type CacheLike,
  type Deps,
  type Env,
} from '../src/handle';

const SITE = 'https://owner.github.io';
const env: Env = { ALLOWED_ORIGINS: `${SITE}, http://localhost:5173` };
const IMG = '/GBA/support-texture/0123ABCD.webp';

function fakeCache() {
  const store = new Map<string, Response>();
  const cache: CacheLike & { store: Map<string, Response> } = {
    store,
    match: async (req) => {
      expect(req.method).toBe('GET');
      expect([...req.headers.keys()]).toEqual([]);
      return store.get(req.url)?.clone();
    },
    put: async (req, res) => {
      store.set(req.url, res);
    },
  };
  return cache;
}

function setup(
  answer: (req: Request) => Response | Promise<Response>,
  cache: CacheLike | null = fakeCache(),
  timeout?: Deps['timeout'],
) {
  const waits: Promise<unknown>[] = [];
  const fetch = vi.fn(async (req: Request) => answer(req));
  const deps: Deps = { fetch, cache: cache ?? undefined, waitUntil: (p) => waits.push(p), timeout };
  const run = async (path: string, init: RequestInit = {}) => {
    const res = await handle(new Request(`https://proxy.example.workers.dev${path}`, init), env, deps);
    await Promise.all(waits);
    return res;
  };
  return { fetch, run, cache };
}

const webp = (body = new Uint8Array([1, 2, 3]), headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'Content-Type': 'image/webp', ETag: '"img1"', ...headers } });
const json = (body = '{}', headers: Record<string, string> = {}) =>
  new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', ETag: '"v1"', ...headers },
  });

describe('routes', () => {
  it.each([
    '/index.json',
    '/GB/support-texture/DEADBEEF.png',
    '/GBC/wheel/pokemon-gold.webp',
    '/GBA/wheel/0123ABCD.png',
    '/GBA/support-texture/a-b-c.webp',
  ])('relays %s', async (path) => {
    const { run, fetch } = setup((req) =>
      req.url.endsWith('.json')
        ? json()
        : new Response('x', {
            headers: { 'Content-Type': req.url.endsWith('.png') ? 'image/png' : 'image/webp' },
          }),
    );
    const res = await run(path);
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0].url).toBe(UPSTREAM + path.slice(1));
  });

  it.each([
    '/',
    '/index.JSON',
    '/NDS/support-texture/DEADBEEF.png',
    '/GBA/box-3D/DEADBEEF.png',
    '/GBA/support-texture/DEADBEE.png',
    '/GBA/support-texture/DEADBEEF.jpg',
    '/GBA//support-texture/DEADBEEF.png',
    '/GBA/support-texture/%44EADBEEF.png',
    '/GBA/wheel/Pokemon.png',
    '/GBA/wheel/-a.png',
    '/fetch_example_1.png',
  ])('refuses %s with 404', async (path) => {
    const { run, fetch } = setup(() => json());
    const res = await run(path);
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toMatch(/^text\/plain/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never leaves the allowlist through dot segments', async () => {
    const { run, fetch } = setup(() => json());
    // URL parsing folds `..` before the Worker sees it; what is left must still be an allowed path.
    await run('/GBA/../../etc/passwd');
    await run('/GBA/wheel/../../index.json');
    for (const [req] of fetch.mock.calls) expect(req.url).toBe(`${UPSTREAM}index.json`);
  });

  it.each(['/index.json?x=1', '/index.json?', '/GBA/wheel/abc.png?cb=2'])(
    'refuses a query string: %s',
    async (p) => {
      const { run, fetch } = setup(() => json());
      expect((await run(p)).status).toBe(400);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

describe('methods', () => {
  it.each(['POST', 'PUT', 'DELETE', 'PATCH'])('%s gets 405', async (method) => {
    const { run, fetch } = setup(() => json());
    const res = await run('/index.json', { method });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers a preflight itself', async () => {
    const { run, fetch } = setup(() => json());
    const res = await run('/index.json', {
      method: 'OPTIONS',
      headers: { Origin: SITE, 'Access-Control-Request-Headers': 'if-none-match' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD');
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('If-None-Match');
    expect(res.headers.get('Access-Control-Max-Age')).toBe('86400');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a preflight from another origin', async () => {
    const { run } = setup(() => json());
    const res = await run('/index.json', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('forwards HEAD as HEAD and does not cache it', async () => {
    const cache = fakeCache();
    const { run, fetch } = setup(
      () => new Response(null, { headers: { 'Content-Type': 'image/webp' } }),
      cache,
    );
    const res = await run(IMG, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(fetch.mock.calls[0]![0].method).toBe('HEAD');
    expect(cache.store.size).toBe(0);
  });

  it('answers HEAD from a cached GET', async () => {
    const { run, fetch } = setup(() => webp());
    await run(IMG);
    const res = await run(IMG, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Cache')).toBe('HIT');
    expect(await res.text()).toBe('');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('CORS', () => {
  it('echoes an allowed origin with Vary and exposes ETag', async () => {
    const { run } = setup(() => json());
    const res = await run('/index.json', { headers: { Origin: 'http://localhost:5173' } });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(res.headers.get('Vary')).toBe('Origin');
    expect(res.headers.get('Access-Control-Expose-Headers')).toBe('ETag');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
  });

  it('refuses another origin without asking upstream', async () => {
    const { run, fetch } = setup(() => json());
    const res = await run('/index.json', { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves no-Origin requests without CORS headers', async () => {
    const { run } = setup(() => json());
    const res = await run('/index.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  // Without it, Chromium reused an <img>'s cached copy (no CORS headers, max-age=86400) for the app's CORS fetch of
  // the same label, and the fetch failed (e2e/proxy.spec.ts checks the header end to end).
  it('says Vary: Origin on every answer, CORS or not', async () => {
    const { run } = setup((req) => (req.url.endsWith('.json') ? json() : webp()));
    const answers = [
      await run(IMG),
      await run(IMG, { headers: { Origin: SITE } }),
      await run(IMG, { headers: { Origin: 'https://evil.example' } }),
      await run('/index.json'),
      await run('/nope'),
      await run('/index.json', { method: 'POST' }),
    ];
    expect(answers.map((r) => r.status)).toEqual([200, 200, 403, 200, 404, 405]);
    for (const res of answers) expect(res.headers.get('Vary')).toBe('Origin');
  });

  it('puts CORS on a 404 too, so the page can tell "not there" from "unreachable"', async () => {
    const { run } = setup(() => new Response('nope', { status: 404 }));
    const res = await run(IMG, { headers: { Origin: SITE } });
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
  });

  it('origin matching is exact', async () => {
    const { run } = setup(() => json());
    for (const o of [`${SITE}/`, 'https://OWNER.github.io', 'https://owner.github.io.evil.example']) {
      expect((await run('/index.json', { headers: { Origin: o } })).status).toBe(403);
    }
  });

  it('reads configured origins the way browsers send them', () => {
    expect(
      allowedOrigins({
        ALLOWED_ORIGINS:
          ' https://Owner.GitHub.io/ ,http://localhost:5173/app,null,owner.github.io,file:///x,*,',
      }),
    ).toEqual(['https://owner.github.io', 'http://localhost:5173', '*']);
    expect(allowedOrigins({})).toEqual([]);
  });

  it('allows an origin configured with a trailing slash or capitals, and never "null"', async () => {
    const deps: Deps = { fetch: async () => json(), waitUntil: () => {} };
    const ask = (origin: string) =>
      handle(
        new Request('https://proxy.example/index.json', { headers: { Origin: origin } }),
        { ALLOWED_ORIGINS: 'https://Owner.github.io/,null' },
        deps,
      );
    const ok = await ask(SITE);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect((await ask('null')).status).toBe(403);
  });
});

describe('upstream request', () => {
  it('carries no client headers', async () => {
    const { run, fetch } = setup(() => json());
    await run('/index.json', {
      headers: {
        Origin: SITE,
        Cookie: 'a=b',
        'User-Agent': 'Browser/1',
        'CF-Connecting-IP': '203.0.113.9',
        Referer: `${SITE}/`,
        'If-None-Match': '"old"',
      },
    });
    const req = fetch.mock.calls[0]![0];
    expect(req.url).toBe(`${UPSTREAM}index.json`);
    expect(req.method).toBe('GET');
    expect(Object.fromEntries(req.headers)).toEqual({
      accept: 'application/json',
      'user-agent': 'cart-art-proxy',
      'if-none-match': '"old"',
    });
    expect(req.redirect).toBe('manual');
  });
});

describe('cache', () => {
  it('stores a 200 without Set-Cookie, Vary or upstream CORS, and serves the next request from it', async () => {
    const cache = fakeCache();
    const { run, fetch } = setup(
      () =>
        json('{"a":1}', {
          'Set-Cookie': 'x=y',
          Vary: 'Accept-Encoding',
          'Access-Control-Allow-Origin': '*',
          'Last-Modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
        }),
      cache,
    );
    const first = await run('/index.json', { headers: { Origin: SITE } });
    expect(first.headers.get('X-Cache')).toBe('MISS');
    expect(first.headers.get('Cache-Control')).toBe('no-cache');
    expect(first.headers.get('Set-Cookie')).toBeNull();
    expect(await first.text()).toBe('{"a":1}');

    const stored = cache.store.get(`${UPSTREAM}index.json`)!;
    expect(Object.fromEntries(stored.headers)).toEqual({
      'cache-control': 'public, s-maxage=3600',
      'content-type': 'application/json',
      etag: '"v1"',
      'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
    });

    const second = await run('/index.json', { headers: { Origin: 'http://localhost:5173' } });
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(second.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(second.headers.get('ETag')).toBe('"v1"');
    expect(second.headers.get('Last-Modified')).toBe('Tue, 01 Dec 2026 00:00:00 GMT');
    expect(await second.text()).toBe('{"a":1}');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives images a week at the edge and a day in the browser', async () => {
    const cache = fakeCache();
    const { run } = setup(() => webp(), cache);
    const res = await run(IMG);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(cache.store.get(UPSTREAM + IMG.slice(1))!.headers.get('Cache-Control')).toBe(
      'public, s-maxage=604800',
    );
  });

  it('caches a 404 for an hour as a small stub', async () => {
    const cache = fakeCache();
    const { run, fetch } = setup(() => new Response('big upstream page', { status: 404 }), cache);
    const a = await run(IMG);
    expect(a.status).toBe(404);
    expect(await a.text()).toBe('Not found');
    const b = await run(IMG);
    expect(b.status).toBe(404);
    expect(b.headers.get('X-Cache')).toBe('HIT');
    expect(b.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(cache.store.get(UPSTREAM + IMG.slice(1))!.headers.get('Cache-Control')).toBe(
      'public, s-maxage=3600',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [500, 502],
    [502, 502],
    [504, 502],
    [408, 502],
    [429, 503],
    [503, 503],
  ])('never caches upstream %i, answers %i with Retry-After', async (up, out) => {
    const cache = fakeCache();
    const { run, fetch } = setup(
      () => new Response('err', { status: up, headers: { 'Retry-After': '120' } }),
      cache,
    );
    const res = await run('/index.json', { headers: { Origin: SITE } });
    expect(res.status).toBe(out);
    expect(res.headers.get('Retry-After')).toBe('120');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect(cache.store.size).toBe(0);
    await run('/index.json');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('turns redirects and other answers into 502', async () => {
    const { run } = setup(
      () => new Response(null, { status: 301, headers: { Location: 'https://elsewhere/' } }),
    );
    const res = await run('/index.json');
    expect(res.status).toBe(502);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('works with no cache at all', async () => {
    const { run, fetch } = setup(() => json(), null);
    expect((await run('/index.json')).status).toBe(200);
    expect((await run('/index.json')).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('ETag and 304', () => {
  it('answers 304 from the cache when the ETag matches (weakly, in a list)', async () => {
    const { run, fetch } = setup(() => json());
    await run('/index.json');
    const res = await run('/index.json', { headers: { Origin: SITE, 'If-None-Match': '"x", W/"v1"' } });
    expect(res.status).toBe(304);
    expect(res.headers.get('ETag')).toBe('"v1"');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('answers 200 from the cache when the ETag differs', async () => {
    const { run } = setup(() => json('{"b":2}'));
    await run('/index.json');
    const res = await run('/index.json', { headers: { 'If-None-Match': '"old"' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"b":2}');
  });

  it('passes an upstream 304 through on a cache miss', async () => {
    const cache = fakeCache();
    const { run, fetch } = setup(() => new Response(null, { status: 304, headers: { ETag: '"v1"' } }), cache);
    const res = await run('/index.json', { headers: { 'If-None-Match': '"v1"' } });
    expect(res.status).toBe(304);
    expect(res.headers.get('ETag')).toBe('"v1"');
    expect(fetch.mock.calls[0]![0].headers.get('If-None-Match')).toBe('"v1"');
    expect(cache.store.size).toBe(0);
  });

  it('caches an upstream 200 and turns it into a 304 when it matches', async () => {
    const cache = fakeCache();
    const { run } = setup(() => json(), cache);
    const res = await run('/index.json', { headers: { 'If-None-Match': '"v1"' } });
    expect(res.status).toBe(304);
    expect(cache.store.size).toBe(1);
  });

  it('compares weakly', () => {
    expect(etagMatches('W/"a"', '"a"')).toBe(true);
    expect(etagMatches('"a"', 'W/"a"')).toBe(true);
    expect(etagMatches('*', '"a"')).toBe(true);
    expect(etagMatches('"b", "c"', '"a"')).toBe(false);
    expect(etagMatches(null, '"a"')).toBe(false);
    expect(etagMatches('"a"', null)).toBe(false);
  });
});

describe('checks', () => {
  it.each([
    ['/index.json', 'text/html'],
    [IMG, 'image/png'],
    ['/GB/wheel/DEADBEEF.png', 'image/webp'],
    [IMG, ''],
  ])('%s with Content-Type %j is a 502 and not cached', async (path, type) => {
    const cache = fakeCache();
    const { run } = setup(() => new Response('x', { headers: type ? { 'Content-Type': type } : {} }), cache);
    expect((await run(path)).status).toBe(502);
    expect(cache.store.size).toBe(0);
  });

  it('accepts parameters on the content type', async () => {
    const { run } = setup(() => json('{}', { 'Content-Type': 'Application/JSON; charset=utf-8' }));
    expect((await run('/index.json')).status).toBe(200);
  });

  it('refuses an image whose Content-Length is over the cap', async () => {
    const cache = fakeCache();
    const { run } = setup(
      () => webp(new Uint8Array(1), { 'Content-Length': String(IMAGE_MAX_BYTES + 1) }),
      cache,
    );
    expect((await run(IMG)).status).toBe(502);
    expect(cache.store.size).toBe(0);
  });

  it('refuses an image that streams past the cap with no length', async () => {
    const cache = fakeCache();
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ < 5) c.enqueue(chunk);
        else c.close();
      },
    });
    const { run } = setup(() => new Response(body, { headers: { 'Content-Type': 'image/webp' } }), cache);
    expect((await run(IMG)).status).toBe(502);
    expect(cache.store.size).toBe(0);
  });

  it('accepts an image exactly at the cap', async () => {
    const { run } = setup(() => webp(new Uint8Array(IMAGE_MAX_BYTES)));
    const res = await run(IMG);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(IMAGE_MAX_BYTES);
  });

  it('times out with 504, with the timeout of the route', async () => {
    const asked: number[] = [];
    const { run } = setup(
      (req) => {
        req.signal.throwIfAborted();
        return json();
      },
      fakeCache(),
      (ms) => {
        asked.push(ms);
        return AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
      },
    );
    expect((await run('/index.json')).status).toBe(504);
    expect((await run(IMG)).status).toBe(504);
    expect(asked).toEqual([15_000, 60_000]);
  });

  it('answers 502 when the host is unreachable', async () => {
    const { run } = setup(() => {
      throw new TypeError('fetch failed');
    });
    expect((await run('/index.json')).status).toBe(502);
  });

  it('times out with 504 when the body stalls past the timeout, and caches nothing', async () => {
    const cache = fakeCache();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1]));
        c.error(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      },
    });
    const { run } = setup(() => new Response(body, { headers: { 'Content-Type': 'image/webp' } }), cache);
    expect((await run(IMG)).status).toBe(504);
    expect(cache.store.size).toBe(0);
  });

  it('answers 502 when the body is cut off for another reason', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.error(new TypeError('terminated'));
      },
    });
    const { run } = setup(() => new Response(body, { headers: { 'Content-Type': 'image/webp' } }));
    expect((await run(IMG)).status).toBe(502);
  });
});
