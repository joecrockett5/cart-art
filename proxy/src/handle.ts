// The art proxy's whole behaviour, as a pure function of the request (docs/research/04-art-service.md §4). It relays
// only slot's label index and label images from the fixed upstream, caches them at the edge, and adds CORS for the
// configured page origins. It forwards no client headers, no query strings and no cookies, and logs nothing.

/** The only upstream. Fixed: this Worker is a relay for slot's art host and nothing else. */
export const UPSTREAM = 'https://art.slot-cfw.fyi/';

export const INDEX_ROUTE = /^\/index\.json$/;
export const IMAGE_ROUTE =
  /^\/(GB|GBC|GBA)\/(support-texture|wheel)\/([0-9A-F]{8}|[a-z0-9]{1,80}(?:-[a-z0-9]{1,80}){0,20})\.(webp|png)$/;

export const INDEX_MAX_BYTES = 16 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const INDEX_TIMEOUT_MS = 15_000;
export const IMAGE_TIMEOUT_MS = 60_000;

export interface Env {
  /** Comma-separated exact origins allowed to read responses, e.g. `https://me.github.io,http://localhost:5173`. */
  ALLOWED_ORIGINS?: string;
}

/** The part of the Workers Cache API (`caches.default`) the proxy uses. */
export interface CacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface Deps {
  fetch: (request: Request) => Promise<Response>;
  cache?: CacheLike;
  waitUntil: (promise: Promise<unknown>) => void;
  /** Defaults to `AbortSignal.timeout`. */
  timeout?: (ms: number) => AbortSignal;
}

interface Route {
  path: string;
  type: string;
  maxBytes: number;
  timeoutMs: number;
  /** Cache-Control for the edge copy. */
  edge: string;
  /** Cache-Control sent to the browser. */
  browser: string;
}

const NEGATIVE_EDGE = 'public, s-maxage=3600';
const NEGATIVE_BROWSER = 'public, max-age=3600';
const ALLOW = 'GET, HEAD, OPTIONS';

function route(path: string): Route | null {
  if (INDEX_ROUTE.test(path)) {
    return {
      path,
      type: 'application/json',
      maxBytes: INDEX_MAX_BYTES,
      timeoutMs: INDEX_TIMEOUT_MS,
      edge: 'public, s-maxage=3600',
      browser: 'no-cache',
    };
  }
  const m = IMAGE_ROUTE.exec(path);
  if (!m) return null;
  return {
    path,
    type: m[4] === 'webp' ? 'image/webp' : 'image/png',
    maxBytes: IMAGE_MAX_BYTES,
    timeoutMs: IMAGE_TIMEOUT_MS,
    edge: 'public, s-maxage=604800',
    browser: 'public, max-age=86400',
  };
}

/**
 * The configured origins, each in the form a browser sends in `Origin`, so `https://Me.github.io/` still matches
 * `https://me.github.io`. `*` is kept; an entry that is not an http(s) origin (a typo, `null`) is dropped.
 */
export function allowedOrigins(env: Env): string[] {
  const out: string[] = [];
  for (const entry of (env.ALLOWED_ORIGINS ?? '').split(',')) {
    const s = entry.trim();
    if (s === '*') {
      out.push(s);
      continue;
    }
    try {
      const url = new URL(s);
      if (url.protocol === 'https:' || url.protocol === 'http:') out.push(url.origin);
    } catch {
      // Not an origin.
    }
  }
  return out;
}

function baseHeaders(origin: string | null): Headers {
  const h = new Headers();
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Cross-Origin-Resource-Policy', 'cross-origin');
  // On every answer, with or without CORS headers: they depend on `Origin`, so a browser or shared cache that kept
  // an answer to an `<img>` or a plain visit (no `Origin`, so no CORS headers) must not reuse it for the app's fetch.
  h.set('Vary', 'Origin');
  if (origin !== null) {
    h.set('Access-Control-Allow-Origin', origin);
    h.set('Access-Control-Expose-Headers', 'ETag');
  }
  return h;
}

function text(status: number, body: string, headers: Headers): Response {
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
  return new Response(body, { status, headers });
}

/** Weak comparison of an `If-None-Match` list against one ETag (RFC 9110 §13.1.2). */
export function etagMatches(ifNoneMatch: string | null, etag: string | null): boolean {
  if (ifNoneMatch === null || etag === null) return false;
  const weak = (t: string) => t.trim().replace(/^W\//, '');
  const want = weak(etag);
  return ifNoneMatch.split(',').some((t) => t.trim() === '*' || weak(t) === want);
}

function timedOut(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError');
}

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase();
}

/** The body, or null once it passes `max` bytes. */
async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** A response for the client from a stored (edge) response: our own headers, the browser's Cache-Control. */
function fromStored(
  stored: Response,
  body: BodyInit | null,
  r: Route,
  origin: string | null,
  method: string,
  ifNoneMatch: string | null,
  hit: boolean,
): Response {
  const h = baseHeaders(origin);
  const etag = stored.headers.get('ETag');
  const lastModified = stored.headers.get('Last-Modified');
  if (etag !== null) h.set('ETag', etag);
  if (lastModified !== null) h.set('Last-Modified', lastModified);
  h.set('X-Cache', hit ? 'HIT' : 'MISS');
  if (stored.status === 404) {
    h.set('Cache-Control', NEGATIVE_BROWSER);
    return text(404, method === 'HEAD' ? '' : 'Not found', h);
  }
  h.set('Cache-Control', r.browser);
  if (etagMatches(ifNoneMatch, etag)) return new Response(null, { status: 304, headers: h });
  h.set('Content-Type', r.type);
  return new Response(method === 'HEAD' ? null : body, { status: 200, headers: h });
}

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const origin = req.headers.get('Origin');
  const origins = allowedOrigins(env);
  const originOk = origin !== null && (origins.includes(origin) || origins.includes('*'));
  const cors = originOk ? origin : null;
  const method = req.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const h = baseHeaders(cors);
    h.set('Allow', ALLOW);
    return text(405, 'Method not allowed', h);
  }
  // The path exactly as sent: no query string (even an empty one) and no fragment.
  const raw = req.url.slice(url.origin.length);
  if (raw.includes('?') || raw.includes('#'))
    return text(400, 'Query strings are not accepted', baseHeaders(cors));
  const r = route(raw);
  if (!r || raw !== url.pathname) return text(404, 'Not found', baseHeaders(cors));
  if (origin !== null && !originOk) return text(403, 'Origin not allowed', baseHeaders(null));

  if (method === 'OPTIONS') {
    const h = baseHeaders(cors);
    if (cors !== null) {
      h.set('Access-Control-Allow-Methods', 'GET, HEAD');
      h.set('Access-Control-Allow-Headers', 'If-None-Match');
      h.set('Access-Control-Max-Age', '86400');
    }
    h.set('Allow', ALLOW);
    return new Response(null, { status: 204, headers: h });
  }

  const upstreamUrl = UPSTREAM + r.path.slice(1);
  const key = new Request(upstreamUrl, { method: 'GET' });
  const ifNoneMatch = req.headers.get('If-None-Match');

  const cached = deps.cache ? await deps.cache.match(key) : undefined;
  if (cached) return fromStored(cached, cached.body, r, cors, method, ifNoneMatch, true);

  const headers = new Headers({ Accept: r.type, 'User-Agent': 'cart-art-proxy' });
  if (ifNoneMatch !== null) headers.set('If-None-Match', ifNoneMatch);
  let res: Response;
  try {
    res = await deps.fetch(
      new Request(upstreamUrl, {
        method: method === 'HEAD' ? 'HEAD' : 'GET',
        headers,
        redirect: 'manual',
        signal: (deps.timeout ?? ((ms) => AbortSignal.timeout(ms)))(r.timeoutMs),
      }),
    );
  } catch (e) {
    return timedOut(e)
      ? text(504, 'Upstream timed out', baseHeaders(cors))
      : text(502, 'Upstream unreachable', baseHeaders(cors));
  }

  const status = res.status;
  if (status === 304) {
    const h = baseHeaders(cors);
    const etag = res.headers.get('ETag');
    if (etag !== null) h.set('ETag', etag);
    h.set('Cache-Control', r.browser);
    return new Response(null, { status: 304, headers: h });
  }
  if (status === 404) {
    void res.body?.cancel().catch(() => {});
    const stub = new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': NEGATIVE_EDGE },
    });
    if (deps.cache && method === 'GET') deps.waitUntil(deps.cache.put(key, stub.clone()));
    return fromStored(stub, null, r, cors, method, null, false);
  }
  if (status === 408 || status === 429 || status >= 500) {
    void res.body?.cancel().catch(() => {});
    const h = baseHeaders(cors);
    const retryAfter = res.headers.get('Retry-After');
    if (retryAfter !== null) h.set('Retry-After', retryAfter);
    return status === 429 || status === 503 ? text(503, 'Upstream busy', h) : text(502, 'Upstream error', h);
  }
  if (status !== 200) {
    void res.body?.cancel().catch(() => {});
    return text(502, 'Unexpected upstream answer', baseHeaders(cors));
  }
  if (mediaType(res.headers.get('Content-Type')) !== r.type) {
    void res.body?.cancel().catch(() => {});
    return text(502, 'Unexpected upstream content type', baseHeaders(cors));
  }
  const length = Number(res.headers.get('Content-Length') ?? NaN);
  if (Number.isFinite(length) && length > r.maxBytes) {
    void res.body?.cancel().catch(() => {});
    return text(502, 'Upstream answer too large', baseHeaders(cors));
  }
  if (method === 'HEAD') return fromStored(res, null, r, cors, method, ifNoneMatch, false);

  // The timeout covers the body too: a host that stalls mid-answer is a timeout, not a cut-off.
  const body = await readCapped(res.body, r.maxBytes).catch((e: unknown) =>
    timedOut(e) ? 'timeout' : undefined,
  );
  if (body === 'timeout') return text(504, 'Upstream timed out', baseHeaders(cors));
  if (body === undefined) return text(502, 'Upstream answer cut off', baseHeaders(cors));
  if (body === null) return text(502, 'Upstream answer too large', baseHeaders(cors));

  // The edge copy: only what we chose to keep (no Set-Cookie, Vary or upstream CORS), with our own TTL.
  const keep = new Headers({ 'Content-Type': r.type, 'Cache-Control': r.edge });
  for (const name of ['ETag', 'Last-Modified']) {
    const v = res.headers.get(name);
    if (v !== null) keep.set(name, v);
  }
  if (deps.cache)
    deps.waitUntil(deps.cache.put(key, new Response(body.slice(), { status: 200, headers: keep })));
  return fromStored(new Response(null, { headers: keep }), body, r, cors, method, ifNoneMatch, false);
}
