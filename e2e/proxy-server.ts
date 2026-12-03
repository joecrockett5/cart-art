// The label proxy chain for e2e/proxy.spec.ts, all on 127.0.0.1 and ephemeral ports: the real proxy code
// (proxy/src/node.ts around proxy/src/handle.ts) in front of a local stand-in for slot's art host. The stand-in
// serves `index.json` and generated label PNGs and, like the real host, sends no CORS headers. The proxy's upstream
// is fixed to the real host in handle.ts; the `fetch` given to the proxy rewrites that prefix to the stand-in, so
// nothing leaves this machine.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UPSTREAM } from '../proxy/src/handle';
import { createProxyServer } from '../proxy/src/node';

export interface UpstreamRequest {
  method: string;
  /** The request target as sent (path and any query). */
  url: string;
  headers: Record<string, string>;
  bodyBytes: number;
}

export interface ProxyChain {
  /** The proxy's base URL, `http://127.0.0.1:<port>/`. */
  url: string;
  /** `127.0.0.1:<port>`, as `URL.host` spells it. */
  host: string;
  /** Every request the stand-in art host received, in order. */
  upstream: UpstreamRequest[];
  /** Stops the proxy only (the art host stays up), closing its open connections. */
  stopProxy(): Promise<void>;
  stop(): Promise<void>;
}

export interface ArtHostFiles {
  /** The index, served as JSON with an ETag. */
  index: unknown;
  /** Label files by path below the host (`GBA/support-texture/<CRC>.png`). */
  files: Record<string, Buffer>;
}

const listen = (server: Server) =>
  new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });

const close = (server: Server) =>
  new Promise<void>((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections();
  });

function artHost(art: ArtHostFiles, log: UpstreamRequest[]) {
  const index = Buffer.from(JSON.stringify(art.index));
  const indexEtag = '"index-1"';
  return (req: IncomingMessage, res: ServerResponse) => {
    let bodyBytes = 0;
    req.on('data', (c: Buffer) => (bodyBytes += c.length));
    req.on('end', () => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers[k] = String(v);
      log.push({ method: req.method ?? '', url: req.url ?? '', headers, bodyBytes });
      // Deliberately no Access-Control-* headers: that is why the proxy exists.
      const send = (status: number, type: string, body: Buffer, extra: Record<string, string> = {}) => {
        res.writeHead(status, { 'Content-Type': type, 'Content-Length': String(body.length), ...extra });
        res.end(req.method === 'HEAD' ? undefined : body);
      };
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', Buffer.from('no'));
      if (req.url === '/index.json') {
        if (req.headers['if-none-match'] === indexEtag) {
          res.writeHead(304, { ETag: indexEtag });
          return res.end();
        }
        return send(200, 'application/json', index, { ETag: indexEtag });
      }
      const file = art.files[(req.url ?? '').slice(1)];
      if (file) return send(200, 'image/png', file, { ETag: `"${file.length}"` });
      send(404, 'text/html', Buffer.from('<h1>Not found</h1>'));
    });
  };
}

/** Starts the art host stand-in and the proxy in front of it, allowing `allowedOrigins` (comma-separated). */
export async function startProxyChain(allowedOrigins: string, art: ArtHostFiles): Promise<ProxyChain> {
  const upstream: UpstreamRequest[] = [];
  const upstreamServer = createServer(artHost(art, upstream));
  const upstreamPort = await listen(upstreamServer);
  const local = `http://127.0.0.1:${upstreamPort}/`;

  const proxyServer = createProxyServer({
    env: { ALLOWED_ORIGINS: allowedOrigins },
    fetch: (r) => {
      if (!r.url.startsWith(UPSTREAM)) throw new Error(`the proxy asked outside its upstream: ${r.url}`);
      return fetch(new Request(local + r.url.slice(UPSTREAM.length), r));
    },
  });
  const proxyPort = await listen(proxyServer);

  return {
    url: `http://127.0.0.1:${proxyPort}/`,
    host: `127.0.0.1:${proxyPort}`,
    upstream,
    stopProxy: () => close(proxyServer),
    stop: async () => {
      await close(proxyServer);
      await close(upstreamServer);
    },
  };
}
