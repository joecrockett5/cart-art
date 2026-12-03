// The only module that makes off-origin requests (.claude/rules/web.md, docs/ARCHITECTURE.md §9). Every request
// goes to the configured art host, for `index.json` or a label image path, with no credentials, no referrer and no
// headers except `If-None-Match`. ROM bytes and file names never reach this module: a CRC appears only as a path
// segment the index chose. docs/research/04-art-service.md §1, §2.3, §5.

/** The index path, relative to the host. */
export const INDEX_PATH = 'index.json';

/**
 * Label image paths the app asks for (04 §1.3, the proxy's allowlist in 04 §4.1): the three systems this app knows,
 * the real label (`support-texture`) and the logo (`wheel`), an upper-case CRC or a slug, `.webp` or `.png`.
 */
export const IMAGE_PATH =
  /^(GB|GBC|GBA)\/(support-texture|wheel)\/([0-9A-F]{8}|[a-z0-9]{1,80}(?:-[a-z0-9]{1,80}){0,20})\.(webp|png)$/;

/** Timeouts and body caps (slot-mini `art/jobs.rs:33-36`; images are capped lower, 04 §5.4). */
export const INDEX_TIMEOUT_MS = 15_000;
export const IMAGE_TIMEOUT_MS = 60_000;
export const INDEX_MAX_BYTES = 16 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Normalise an art host setting: `https://host/path` with exactly one trailing slash (slot-mini `base_url`,
 * `jobs.rs:308-311`). `''` stays `''` (online labels off). `null` = not a usable address: not https (plain http is
 * accepted for localhost only), or it carries credentials, a query or a fragment.
 */
export function normaliseArtHost(input: string): string | null {
  const raw = input.trim();
  if (raw === '') return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const httpsOk = url.protocol === 'https:';
  const localOk = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (!httpsOk && !localOk) return null;
  if (url.username || url.password || url.search || url.hash || raw.includes('?') || raw.includes('#'))
    return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/`;
}

/** A request that `artFetch` will not send: a programming or data error, never a network condition. */
export class NetPolicyError extends Error {
  override name = 'NetPolicyError';
}

/**
 * The host's answer could not be used. `lost`: the host was not reached or is in trouble (network error, timeout,
 * a cut-off body, 408, 429, 5xx: slot-mini `status_fail`, `jobs.rs:255-260`); a run stops and nothing is
 * remembered. `refused`: an answer that means "not there" (any other status, a redirect, a body over the cap).
 */
export class NetError extends Error {
  override name = 'NetError';
  constructor(
    readonly kind: 'lost' | 'refused',
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface ArtFetchOptions {
  /** The configured host, normalised (`normaliseArtHost`). The URL must lie inside it. */
  host: string;
  timeoutMs: number;
  maxBytes: number;
  /** Sent as `If-None-Match` (index revalidation only). */
  etag?: string;
  /** 04 §5.3: `no-store` for the index (so a 304 reaches script), the HTTP cache for images. */
  cache?: RequestCache;
  signal?: AbortSignal;
}

export interface ArtResponse {
  /** 200 (or another 2xx) with a body, or 304 without one. */
  status: number;
  etag: string | null;
  contentType: string | null;
  body: Uint8Array;
}

/** The URL for a path relative to the host, if `artFetch` would send it. */
export function artUrl(host: string, path: string): string | null {
  if (path !== INDEX_PATH && !IMAGE_PATH.test(path)) return null;
  return host + path;
}

/** Whether `url` is a request `artFetch` may make for `host`. */
export function allowedArtUrl(host: string, url: string): boolean {
  if (host === '' || normaliseArtHost(host) !== host || !url.startsWith(host)) return false;
  return artUrl(host, url.slice(host.length)) === url;
}

// Unused bodies are cancelled without waiting: a cancel can stay pending (e.g. on one branch of a teed stream) and
// must never hold up the answer.

function lostStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * GET one art host resource. Resolves for 2xx and 304; throws `NetError` for anything else, `NetPolicyError` for
 * a URL outside the host's allowlist, and the caller's abort reason when `signal` aborts.
 */
export async function artFetch(url: string, opts: ArtFetchOptions): Promise<ArtResponse> {
  if (!allowedArtUrl(opts.host, url))
    throw new NetPolicyError(`refusing a request outside the art host: ${url}`);
  const { signal } = opts;
  signal?.throwIfAborted();

  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort(new NetError('lost', 'the art host took too long to answer'));
  }, opts.timeoutMs);
  const onAbort = () => ctl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });

  const fail = (e: unknown, what: string): never => {
    if (signal?.aborted) throw signal.reason;
    if (timedOut) throw new NetError('lost', 'the art host took too long to answer');
    if (e instanceof NetError) throw e;
    throw new NetError('lost', `${what}: ${e instanceof Error ? e.message : String(e)}`);
  };

  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        mode: 'cors',
        redirect: 'manual',
        cache: opts.cache ?? 'default',
        headers: opts.etag ? { 'If-None-Match': opts.etag } : {},
        signal: ctl.signal,
      });
    } catch (e) {
      return fail(e, "couldn't reach the art host");
    }
    const etag = res.headers.get('ETag');
    const contentType = res.headers.get('Content-Type');
    if (res.status === 304) {
      void res.body?.cancel().catch(() => {});
      return { status: 304, etag, contentType, body: new Uint8Array(0) };
    }
    if (res.type === 'opaqueredirect' || res.status < 200 || res.status > 299) {
      void res.body?.cancel().catch(() => {});
      if (lostStatus(res.status))
        throw new NetError('lost', `the art host answered ${res.status}`, res.status);
      throw new NetError('refused', `the art host answered ${res.status || 'with a redirect'}`, res.status);
    }
    const declared = Number(res.headers.get('Content-Length') ?? NaN);
    if (declared > opts.maxBytes) {
      void res.body?.cancel().catch(() => {});
      throw new NetError('refused', `the answer is larger than ${opts.maxBytes} bytes`, res.status);
    }
    let body: Uint8Array;
    try {
      body = await readCapped(res, opts.maxBytes);
    } catch (e) {
      return fail(e, 'the answer was cut off');
    }
    return { status: res.status, etag, contentType, body };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => {});
      throw new NetError('refused', `the answer is larger than ${max} bytes`, res.status);
    }
    parts.push(value);
  }
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
