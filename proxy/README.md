# cart-art-proxy

An optional Cloudflare Worker that lets slot cart art's "Fetch labels" work when slot's art host
(`https://art.slot-cfw.fyi/`) can't be read from the page directly because it sends no CORS headers.

It relays exactly two kinds of request to that host and nothing else:

- `GET /index.json`
- `GET /<GB|GBC|GBA>/<support-texture|wheel>/<CRC or slug>.<webp|png>`

and adds `Access-Control-Allow-Origin` for the page origins you list. The design and its reasons are in
`docs/research/04-art-service.md` §4.

## What it does

- **Methods:** `GET` and `HEAD` are relayed; `OPTIONS` (the preflight for `If-None-Match`) is answered by the Worker
  itself; anything else gets `405`.
- **Paths:** only the two shapes above, matched exactly and case-sensitively. Any query string gets `400`; any other
  path gets `404`. The upstream is fixed in `src/handle.ts`; it can't be pointed anywhere else.
- **Headers:** the upstream request is built fresh with only `Accept`, `User-Agent: cart-art-proxy` and, when the
  browser revalidates, `If-None-Match`. No cookies, IP addresses, user agents or origins are passed on, and
  `Set-Cookie`, `Vary` and upstream CORS headers are never stored or returned.
- **Cache:** the index is kept at the edge for an hour (the browser revalidates it with its ETag), images for 7 days
  (the browser for 1 day), and "not found" answers for an hour. Errors (`408`, `429`, `5xx`) are never cached and
  come back as `502` or `503`, with `Retry-After` when the host sent one.
- **Checks:** the index must be `application/json` and at most 16 MiB; images must be `image/webp` or `image/png`
  and at most 4 MiB. Timeouts are 15 s for the index and 60 s for images.
- **CORS:** `ALLOWED_ORIGINS` is a comma-separated list of exact origins. A request from any other origin gets `403`.
  Requests with no `Origin` (curl, `<img>`) are served without CORS headers. Credentials are never allowed. `*` works
  but turns the Worker into a public relay for anyone's page, so don't use it.

## Privacy

The Worker logs nothing: there is no `console.log`, `[observability]` is disabled in `wrangler.toml`, and it uses no
KV, D1 or Logpush. The only thing it ever sees from the app is the CRC-keyed path of a label, which is what the art
host would see anyway. Cloudflare itself still handles the traffic under its own terms.

## Deploy

You need a Cloudflare account (the free plan's 100,000 requests a day is plenty for personal use).

```sh
cd proxy
npx wrangler login                   # once; opens the browser
# Edit ALLOWED_ORIGINS in wrangler.toml (replace <owner>), or pass it on the command line:
npx wrangler deploy --var ALLOWED_ORIGINS:https://<owner>.github.io,http://localhost:5173
# → https://cart-art-proxy.<account>.workers.dev
```

Then open slot cart art, go to Settings, and set "Art host" to the Worker's URL.

To try it locally:

```sh
cd proxy
npx wrangler dev
curl -i -H 'Origin: http://localhost:5173' http://localhost:8787/index.json
```

`npx wrangler tail` shows live requests while you debug; nothing is kept once it stops.

Cloudflare has said that Cache API writes can be no-ops on `*.workers.dev`. If responses never carry `X-Cache: HIT`,
attach a custom domain (the commented `routes` line in `wrangler.toml`). The proxy works without the cache; it is just
less polite to the art host.

The tests run with the repo's Vitest (`npm test` at the repo root); they mock `fetch` and the cache and make no real
requests.

## Before you deploy a public one: licence

The label images on slot's art host are scans and logos of commercial cartridges. Their licence is unknown, and
neither slot nor this project grants any right to them. A private proxy used only by you, for your own page, is the
same as your browser fetching them. A **public** proxy (one whose `ALLOWED_ORIGINS` includes pages other people use,
or `*`) **redistributes** those images, and you take that on yourself. Keep the origin list to your own site.

The better fix is for the art host to send CORS headers itself, so no proxy is needed at all. Whether to ask slot's
maintainer for that, and how, is this project's maintainer's call; please don't contact them on the project's
behalf.

## Licence

GPL-3.0-or-later, like the rest of slot cart art.
