// The proxy as a plain Node HTTP server, for self-hosting without Cloudflare (README.md). All behaviour lives in
// `handle.ts`; this file only turns Node's request into a Fetch `Request` and the `Response` back, and keeps the
// cache in memory (`memory-cache.ts`). Node 22.18 or later runs it as it is:
//
//   ALLOWED_ORIGINS=https://me.github.io PORT=8787 node proxy/src/node.ts
//
// It logs nothing but one line at start-up.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { handle, type CacheLike, type Env } from './handle.ts';
import { memoryCache } from './memory-cache.ts';

export interface NodeProxyOptions {
  env: Env;
  /** Defaults to the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
  /** Defaults to a fresh `memoryCache()`; `null` turns caching off. */
  cache?: CacheLike | null;
}

/** Only the path matters to `handle`; the origin is a placeholder that never leaves the process. */
const BASE = 'http://cart-art-proxy.invalid';

function plain(res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(Buffer.byteLength(body)),
    ...extra,
  });
  res.end(body);
}

/** A `(req, res)` listener for `http.createServer` (or `https.createServer`) that runs `handle`. */
export function nodeListener(opts: NodeProxyOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const cache = opts.cache === undefined ? memoryCache() : (opts.cache ?? undefined);
  const upstream = opts.fetch ?? ((r: Request) => fetch(r));
  const waitUntil = (p: Promise<unknown>) => void p.catch(() => {});

  return (req, res) => {
    // The proxy never reads a request body. If one is sent, answer and close the connection rather than let Node
    // drain an upload of any size to keep the connection alive.
    const hasBody =
      req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
    if (hasBody) res.setHeader('Connection', 'close');

    const target = req.url ?? '';
    // Origin-form only (`/path`): an absolute-form or `*` target is not a request for this proxy.
    if (!target.startsWith('/') || target.startsWith('//')) return plain(res, 400, 'Bad request');

    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    let request: Request;
    try {
      request = new Request(BASE + target, { method: req.method ?? 'GET', headers });
    } catch {
      // A method `Request` refuses (CONNECT, TRACE, TRACK) or a malformed target.
      return plain(res, req.method && /^[A-Z]+$/.test(req.method) ? 405 : 400, 'Not accepted', {
        Allow: 'GET, HEAD, OPTIONS',
      });
    }

    void (async () => {
      const out = await handle(request, opts.env, { fetch: upstream, cache, waitUntil });
      const body =
        req.method === 'HEAD' || out.body === null ? null : new Uint8Array(await out.arrayBuffer());
      const head: Record<string, string> = {};
      out.headers.forEach((v, k) => (head[k] = v));
      if (body !== null) head['content-length'] = String(body.byteLength);
      res.writeHead(out.status, head);
      res.end(body ?? undefined);
    })().catch(() => {
      if (!res.headersSent) plain(res, 500, 'Proxy error');
      else res.destroy();
    });
  };
}

/** An HTTP server running the proxy, not yet listening. */
export function createProxyServer(opts: NodeProxyOptions): Server {
  const server = createServer({ maxHeaderSize: 16 * 1024 }, nodeListener(opts));
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env: Env = { ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS };
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '127.0.0.1';
  if (!env.ALLOWED_ORIGINS?.trim())
    process.stderr.write('cart-art-proxy: ALLOWED_ORIGINS is empty, so every page will get 403.\n');
  createProxyServer({ env }).listen(port, host, () => {
    process.stderr.write(`cart-art-proxy listening on http://${host}:${port}/\n`);
  });
}
