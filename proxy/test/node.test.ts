// @vitest-environment node
// The Node entry (src/node.ts) and its in-memory cache, on a local server with a mocked upstream fetch.
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPSTREAM } from '../src/handle';
import { memoryCache, sMaxAge } from '../src/memory-cache';
import { createProxyServer } from '../src/node';

const SITE = 'https://owner.github.io';
const key = (path: string) => new Request(UPSTREAM + path);
const stored = (body: string, cacheControl: string, status = 200) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl },
  });

describe('memoryCache', () => {
  it('reads s-maxage only', () => {
    expect(sMaxAge('public, s-maxage=3600')).toBe(3600);
    expect(sMaxAge('S-MaxAge = 60 , public')).toBe(60);
    expect(sMaxAge('public, max-age=86400')).toBe(0);
    expect(sMaxAge('s-maxage=12x')).toBe(0);
    expect(sMaxAge(null)).toBe(0);
  });

  it('keeps an entry until its s-maxage passes', async () => {
    let t = 0;
    const cache = memoryCache({ now: () => t });
    await cache.put(key('index.json'), stored('{"a":1}', 'public, s-maxage=10'));
    t = 9_999;
    const hit = await cache.match(key('index.json'));
    expect(hit?.status).toBe(200);
    expect(hit?.headers.get('Content-Type')).toBe('application/json');
    expect(await hit?.text()).toBe('{"a":1}');
    t = 10_000;
    expect(await cache.match(key('index.json'))).toBeUndefined();
    expect(cache.size()).toBe(0);
  });

  it('keeps a 404 stub and skips answers with no s-maxage', async () => {
    const cache = memoryCache();
    await cache.put(key('a.png'), stored('Not found', 'public, s-maxage=3600', 404));
    await cache.put(key('b.png'), stored('x', 'no-store'));
    expect((await cache.match(key('a.png')))?.status).toBe(404);
    expect(await cache.match(key('b.png'))).toBeUndefined();
  });

  it('drops the least recently used entries past its byte and entry caps', async () => {
    const cache = memoryCache({ maxBytes: 10, maxEntries: 3 });
    const put = (k: string, body: string) => cache.put(key(k), stored(body, 's-maxage=60'));
    await put('a', '1234');
    await put('b', '1234');
    await cache.match(key('a')); // a is now the most recent
    await put('c', '1234'); // 12 bytes: b goes
    expect(await cache.match(key('b'))).toBeUndefined();
    expect(await cache.match(key('a'))).toBeDefined();
    await put('d', '1');
    await put('e', '1'); // 4 entries: c goes (a was read after c was stored)
    expect(cache.size()).toBe(3);
    expect(await cache.match(key('c'))).toBeUndefined();
    await put('big', '12345678901'); // larger than the whole cache: not kept, nothing evicted for it
    expect(await cache.match(key('big'))).toBeUndefined();
    expect(cache.size()).toBe(3);
  });
});

describe('createProxyServer', () => {
  const servers: ReturnType<typeof createProxyServer>[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise((r) => s.close(r));
    }
  });

  async function start(answer: (req: Request) => Response) {
    const fetch = vi.fn(async (req: Request) => answer(req));
    const server = createProxyServer({ env: { ALLOWED_ORIGINS: SITE }, fetch });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    const send = (
      path: string,
      opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
    ) =>
      new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
        const req = request(
          { host: '127.0.0.1', port, path, method: opts.method, headers: opts.headers },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => (body += c));
            res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
          },
        );
        req.on('error', reject);
        req.end(opts.body);
      });
    return { fetch, send };
  }

  const json = () =>
    new Response('{"x":1}', {
      headers: { 'Content-Type': 'application/json', ETag: '"v1"', 'Set-Cookie': 'a=b' },
    });

  it('relays through handle() with CORS, a length, and the cache', async () => {
    const { fetch, send } = await start(json);
    const a = await send('/index.json', {
      headers: { Origin: SITE, Cookie: 'c=d', 'X-Forwarded-For': '1.2.3.4' },
    });
    expect(a.status).toBe(200);
    expect(a.body).toBe('{"x":1}');
    expect(a.headers['content-length']).toBe('7');
    expect(a.headers['access-control-allow-origin']).toBe(SITE);
    expect(a.headers['set-cookie']).toBeUndefined();
    expect(a.headers['x-cache']).toBe('MISS');
    expect(Object.fromEntries(fetch.mock.calls[0]![0].headers)).toEqual({
      accept: 'application/json',
      'user-agent': 'cart-art-proxy',
    });
    const b = await send('/index.json', { headers: { Origin: SITE } });
    expect(b.headers['x-cache']).toBe('HIT');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('answers HEAD without a body', async () => {
    const { send } = await start(json);
    await send('/index.json');
    const res = await send('/index.json', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.body).toBe('');
  });

  it.each(['http://127.0.0.1/index.json', '//evil.example/index.json'])(
    'refuses the request target %s',
    async (target) => {
      const { fetch, send } = await start(json);
      expect((await send(target)).status).toBe(400);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('refuses methods Request cannot carry, and closes connections that send a body', async () => {
    const { fetch, send } = await start(json);
    expect((await send('/index.json', { method: 'TRACE' })).status).toBe(405);
    const post = await send('/index.json', { method: 'POST', body: 'rom bytes' });
    expect(post.status).toBe(405);
    expect(post.headers.connection).toBe('close');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 502, not a crash, when the upstream fetch throws', async () => {
    const { send } = await start(() => {
      throw new Error('boom');
    });
    expect((await send('/index.json')).status).toBe(502);
  });
});
