# cart-art-proxy

An optional, self-hosted relay that lets slot cart art's online labels ("Fetch online", "Fetch missing labels") work.
slot's art host (`https://art.slot-cfw.fyi/`) sends no CORS headers to other sites, so a page can't read it
directly. The proxy fetches the label index and label images for the page and adds CORS headers for the page
origins you list.

It runs as a **Cloudflare Worker** (`src/index.ts`) or as a **plain Node server** (`src/node.ts`). Both are thin
wrappers around the same handler, `src/handle.ts`. The design and its reasons are in
`docs/research/04-art-service.md` §4.

## What it does

It relays exactly two kinds of request to the art host and nothing else:

- `GET /index.json`
- `GET /<GB|GBC|GBA>/<support-texture|wheel>/<CRC or slug>.<webp|png>`

- **Methods:** `GET` and `HEAD` are relayed. The proxy answers `OPTIONS` (the preflight for `If-None-Match`)
  itself. Any other method gets `405`. The proxy never reads a request body.
- **Paths:** only the two shapes above are relayed, matched exactly and case-sensitively. A request with a query
  string gets `400`. Any other path gets `404`, and the art host is never asked. The upstream is fixed in
  `src/handle.ts`, and it can't be pointed anywhere else.
- **Headers:** the upstream request is built fresh. It carries only `Accept`, `User-Agent: cart-art-proxy` and,
  when the browser revalidates, `If-None-Match`. No cookies, referrers, IP addresses (`X-Forwarded-For`,
  `CF-Connecting-IP`), user agents or origins are passed on. `Set-Cookie`, `Vary` and the upstream's CORS headers
  are never stored or returned.
- **Cache:** the index is kept for an hour (the browser revalidates it with its ETag). Images are kept for 7 days,
  and the browser keeps them for 1 day. "Not found" answers are kept for an hour. Errors (`408`, `429`, `5xx`) are
  never cached. They come back as `502` or `503`, with `Retry-After` when the host sent one. On a cache miss, a
  browser's `If-None-Match` is passed on, so a revalidation costs the art host a `304`, not the whole index.
- **Checks:**
  - The index must be `application/json` and at most 16 MiB. Images must be `image/webp` or `image/png` and at
    most 4 MiB.
  - Timeouts are 15 s for the index and 60 s for an image, including the body. A timeout is a `504`; a host that
    can't be reached is a `502`.
  - Redirects are not followed.
- **CORS:** `ALLOWED_ORIGINS` is a comma-separated list of page origins, such as
  `https://me.github.io,http://localhost:5173`. Each entry is read the way browsers send `Origin`: scheme, host and
  port. A trailing `/` or a path is ignored, and an entry that isn't an `http(s)` origin is dropped.
  - A request from any other origin gets `403`.
  - Requests with no `Origin` (curl, `<img>`) are served without CORS headers. Every answer says `Vary: Origin`,
    so a cached copy is never reused for the page's CORS request.
  - Only `ETag` is exposed beyond the CORS-safelisted headers. That is all the app reads.
  - Credentials are never allowed.
  - `*` works, but it turns the proxy into a public relay for anyone's page, so don't use it.

## Privacy

The proxy logs nothing about requests. There is no request logging in the code. `[observability]` is disabled in
`wrangler.toml`, and the Worker uses no KV, D1 or Logpush. The Node server prints one line when it starts.

The only thing the proxy ever sees from the app is the CRC-keyed path of a label, which is what the art host would
see anyway. The app never sends ROM bytes or file names (`e2e/proxy.spec.ts` checks both the proxy and the art
host's side of this).

Your host still sees the traffic under its own terms: Cloudflare, or whoever runs your server. Cloudflare may also
add its own headers to the Worker's requests, such as `CF-Worker` with the Worker's domain. Those identify your
proxy, not the people using it.

## Option 1: Cloudflare Workers

You need a Cloudflare account. The free plan's 100,000 requests a day is plenty for personal use.

1. Edit `ALLOWED_ORIGINS` in `wrangler.toml`. Replace `<owner>` with the GitHub account that hosts the site, or use
   your own domain. Remove `http://localhost:5173` unless you run the app locally.
2. Deploy:

   ```sh
   cd proxy
   npx wrangler login       # once; opens the browser
   npx wrangler deploy      # → https://cart-art-proxy.<account>.workers.dev
   ```

To try it locally first:

```sh
cd proxy
npx wrangler dev
curl -i -H 'Origin: http://localhost:5173' http://localhost:8787/index.json
```

`npx wrangler tail` shows live requests while you debug. Nothing is kept once it stops.

Cloudflare has said that Cache API writes can be no-ops on `*.workers.dev`. If responses never carry
`X-Cache: HIT`, attach a custom domain (the commented `routes` line in `wrangler.toml`). The proxy works without
the cache; it is just less polite to the art host.

## Option 2: Node

You need Node 22.18 or later, which runs the TypeScript sources directly. There is nothing to install.

```sh
ALLOWED_ORIGINS=https://me.github.io PORT=8787 HOST=127.0.0.1 node proxy/src/node.ts
# cart-art-proxy listening on http://127.0.0.1:8787/
```

- `PORT` defaults to `8787` and `HOST` to `127.0.0.1`.
- The cache is in memory: at most 64 MiB, emptied when the process stops.
- The server speaks plain HTTP. The app accepts plain `http://` only for `localhost`, `127.0.0.1` and `[::1]`, so
  anywhere else, put it behind a reverse proxy that serves HTTPS, such as Caddy or nginx. Then set `HOST` to the
  address that reverse proxy connects to.
- To embed it in your own server, `nodeListener({ env: { ALLOWED_ORIGINS } })` returns a `(req, res)` listener for
  `http.createServer` or `https.createServer`.

A proxy on `127.0.0.1` is the simplest choice when you also run the app locally (`npm run dev`). A page on a public
site that asks for a local address may be blocked or prompted by the browser's local-network protections.

## Pointing the app at it

- **In the app:** open **Settings**, enter the proxy's address in **Art host** (for example
  `https://cart-art-proxy.<account>.workers.dev/`), and press **Test**. Then press **Save**. The setting is kept
  in the browser. To turn online labels off again, empty the field.
- **At build time:** build the site with `VITE_ART_HOST=https://…/` to make the proxy the default art host. The
  default applies only to people who have never saved Settings; once someone saves, their own value wins. The
  hosted site is built by `.github/workflows/pages.yml`.

The art host must be an `https://` address, or `http://` on `localhost`, `127.0.0.1` or `[::1]`. Remember to add
the app's origin to `ALLOWED_ORIGINS`. If it's missing, the app reports that the host "can't be read from this
page".

## Tests

The tests run with the repo's Vitest (`npm test` at the repo root). `test/handle.test.ts` and `test/node.test.ts`
mock `fetch` and make no real requests.

`e2e/proxy.spec.ts` (`npm run e2e`) runs the real handler as a Node server between the browser and a local stand-in
for the art host. Nothing leaves the machine.

## Before you deploy a public one: licence

The label images on slot's art host are scans and logos of commercial cartridges. Their licence is unknown, and
neither slot nor this project grants any right to them.

A private proxy used only by you, for your own page, is the same as your browser fetching them. A **public** proxy
**redistributes** those images, and you take that on yourself. A proxy is public when its `ALLOWED_ORIGINS`
includes pages other people use, or is `*`. Keep the origin list to your own site.

The better fix is for the art host to send CORS headers itself, so that no proxy is needed. Whether to ask slot's
maintainer for that, and how, is this project's maintainer's call. Please don't contact them on the project's
behalf.

## Licence

GPL-3.0-or-later, like the rest of slot cart art.
