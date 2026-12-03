# 04 — slot's online art service: protocol, CORS, proxy and client design

Researched 2026-12-03. Read-only. References: `reference/slot-mini` @ `57fa101`, `reference/slot` @ `07c4a33`,
`reference/cart-studio-web` @ `2ea681d`. Line numbers are for those commits. "slot-mini `art/`" means
`reference/slot-mini/crates/slot-mini/src/art/`.

Network checks were made on 2026-12-03 around 20:03 UTC from this sandbox: 4 requests to `index.json` (GET, GET with
`Origin`, OPTIONS preflight, HEAD with the Cart Studio origin), 1 conditional GET, and for one label a HEAD and a GET of
the `.webp` plus a HEAD of the `.png`. Nothing else was sent.

---

## 0. Summary

- **Host:** `https://art.slot-cfw.fyi/`. It is a static host behind Cloudflare. **Index:** `index.json`, about 2.27 MB
  and 15,037 entries. Most keys are **upper-case, zero-padded 8-hex CRC32s**. 66 are slugs that carry a `crcs` alias
  list.
- **Entry → image:** `support-texture` is the scanned "real" label and `wheel` is the logo. Paths are relative to the
  base URL, e.g. `GBA/support-texture/1234ABCD.png`. The client asks for `…​.webp` first and then the `.png` the
  index names. **On the live host the `.png` returned 404 and only the `.webp` exists**, so the WebP-first rule is
  required in practice.
- **CORS:** the host has an origin allowlist. `https://studio.slot-cfw.fyi` gets `Access-Control-Allow-Origin`, but
  any other origin gets nothing (`Vary: Origin`), and a preflight from another origin gets **403**. No
  `Access-Control-Expose-Headers` is sent. A GitHub Pages app therefore cannot read the index or the images directly.
- **Labels:** slot-mini turns a real label into a cover-cropped, box-filtered RGB PNG of **1280×661 (GBA)** or
  **1024×901 (GB/GBC)**. A logo is composed onto a gradient ground and tagged `slot-label: logo rrggbb`. Both paths
  are deterministic Rust that we can port to WASM.

---

## 1. Protocol

### 1.1 Base URL and settings

| Fact | Where |
|---|---|
| Default host `https://art.slot-cfw.fyi` | `reference/slot-mini/crates/slot-mini/src/settings.rs:18-19` |
| Overridable with `art_host = …` in `settings.txt`; empty means the default | `…/settings.rs:91-95` |
| On/off with `online_labels = on/off` (default on) | `…/settings.rs:90`, `art/mod.rs:5-6` |
| Base is normalised to exactly one trailing slash: `format!("{}/", host.trim_end_matches('/'))` | `art/jobs.rs:308-311` |
| slot itself hard-codes `ART_BASE = "https://art.slot-cfw.fyi/"` | `reference/slot/crates/slot/src/art/jobs.rs:15` |
| Cart Studio: `?art=<base>` URL parameter, default `https://art.slot-cfw.fyi/`; an empty `?art=` turns the set off | `reference/cart-studio-web/web/studio.js:166-168` |

All URLs are built as `base + relative path`. Cart Studio uses `new URL(path, base)` (`web/libretro.js:52,67`), which
behaves the same for a base that ends in `/`.

### 1.2 Index request

`GET {base}index.json`, with `If-None-Match: <stored ETag>` when one is cached (`art/jobs.rs:279-283`). A 304 means
"not modified", whether ureq reports it as an error or as a status (`jobs.rs:286,289-291`). On 200 the body is read
up to 16 MiB (`DOWNLOAD_LIMIT`, `jobs.rs:36,297-304`) and the `etag` header is kept (`jobs.rs:292-296`).

Observed live (2026-12-03):

```
HTTP/2 200
content-type: application/json
content-length: 2270619
etag: "a756ae45d8d9407cf71448bc0a78cc7e"
last-modified: Sun, 08 Nov 2026 00:05:52 GMT
vary: Origin
accept-ranges: bytes
server: cloudflare
cf-cache-status: DYNAMIC
(no cache-control, no access-control-*)
```

A conditional GET with that ETag returned **304** and the same ETag. The index has **no `Cache-Control`**, and
`cf-cache-status: DYNAMIC` means Cloudflare does not cache it at the edge, so every index GET reaches the origin. The
quoted 32-hex ETag looks like an MD5 object store (R2/S3-style). That is an inference, not something verified.

### 1.3 Index schema

The top level is a JSON object. Keys are either:

- **a CRC32**: 8 hex digits. Live: 14,971 keys, **all upper case**, zero-padded (e.g. `000206C0`). slot-mini accepts
  any key whose length is exactly 8 and that `u32::from_str_radix(key, 16)` parses (`art/index.rs:57-62`), so case
  does not matter to it. Cart Studio looks keys up directly as `crc.toString(16).toUpperCase().padStart(8,'0')`
  (`web/studio.js:164-165`), so **upper case is the canonical form**.
- **a slug** (66 live, e.g. `gba-video-pokemon-volume-1` or `pokemon-prism`) for homebrew, hacks and GBA Video
  carts. A slug entry has `name`, `platform`, optional `aka`, and a **`crcs`** array of upper-case CRC strings. slot-mini
  maps every CRC in `crcs` to the entry (`art/index.rs:41-47`). Cart Studio also uses slugs for name matching
  (`web/extras.js:15-27`).

Entry fields (live counts):

| Field | Count | Used by slot-mini | Meaning |
|---|---|---|---|
| `support-texture` | 12,329 | `Entry.real` (`index.rs:67`) | scanned **real** label ("physical media texture" in ES-DE naming) |
| `wheel` | 12,563 | `Entry.logo` (`index.rs:68`) | transparent game **logo** |
| `box-3D` | 14,496 | no (slot uses it for box art: `reference/slot/crates/slot/src/art/index.rs`, `boxed: path("box-3D")`) | 3D box render |
| `look` | 7,178 | `Entry.look` (`index.rs:82-100`) | ground colour and optional band for logo labels |
| `crcs`, `name`, `platform`, `aka` | 66 / 66 / 66 / 20 | `crcs` only | slug entries |

Anonymised example entry (the shape is real, the CRC is made up):

```json
{
  "1234ABCD": {
    "box-3D": "GBA/box-3D/1234ABCD.png",
    "support-texture": "GBA/support-texture/1234ABCD.png",
    "wheel": "GBA/wheel/1234ABCD.png",
    "look": { "band": null, "by": "analysis", "ground": "3067a3", "sure": true }
  },
  "some-homebrew-slug": {
    "name": "Some Homebrew", "platform": "GBC", "crcs": ["89ABCDEF", "0F1E2D3C"],
    "support-texture": "GBC/support-texture/some-homebrew-slug.png",
    "wheel": "GBC/wheel/some-homebrew-slug.png",
    "look": { "band": { "colour": "1c1e1f", "edge": "top", "size": 0.046 }, "by": "analysis", "ground": "96392d", "sure": false }
  }
}
```

Every path in the live index (39,388 of them) matches

```
^(GB|GBC|GBA|NDS)/(box-3D|support-texture|wheel)/([0-9A-F]{8}|[a-z0-9]+(-[a-z0-9]+)*)\.png$
```

The file stem always equals the entry key and the folder always equals the field name. The longest path is 77
characters. Platforms in paths: NDS 17,802, GBA 10,279, GB 5,743, GBC 5,564. **The folder is the art's platform, not
necessarily the cart's.** For example, a GB CRC is aliased to a `GBC/` slug entry (`super-mario-land-dx`). slot-mini
ignores the folder and sizes the label by the **cart's** platform (`art/jobs.rs:130-135`, `make.rs:71-85`).

`look` (`art/index.rs:82-100`; Cart Studio's equivalent is `web/studio.js:175-186`) is accepted only when
`sure === true`. Then `ground` must be 6 hex digits. If `band` is `null`, there is no band. Otherwise `band.size`
must satisfy 0 < size < 0.5, `edge` must be one of top/bottom/left/right, and `colour` must be 6 hex digits. Anything
else means **no look at all**. Live: 2,912 of 7,178 looks are `sure: true`. `by` is always `"analysis"` and is
ignored.

**Alias precedence (port carefully).** `serde_json` is built without `preserve_order` (`reference/slot-mini/Cargo.lock`
lists no `indexmap` dependency for serde_json 1.0.154), so `Value::Object` is a `BTreeMap` and is iterated in
**byte-sorted key order**. Later inserts overwrite earlier ones in `by_crc` (`index.rs:38-48`). Upper-case hex keys
sort before lower-case slugs, so **a slug's `crcs` alias wins over a top-level CRC key**. That happens for 12 live
CRCs, e.g. three Mother 3 dumps → `mother-3-english` and three Pokémon Prism CRCs → `pokemon-prism`. Cart Studio does
the opposite: the cart's own key wins unless the matched game is a slug "extra" (`web/studio.js:773-779`). To match
the device, build the map exactly as slot-mini does: sort keys by UTF-16/byte order, insert the key's own CRC and
then its `crcs`, and let the last write win. Do not rely on JS object order, because all-digit keys such as
`12345678` are integer-like and JS enumerates them first.

### 1.4 CRC

Plain CRC-32 (IEEE, `crc32fast`) of the **whole ROM file**, streamed in 64 KiB chunks (`art/jobs.rs:164-175`; slot:
`reference/slot/crates/slot/src/art/rom.rs:6-17`). There is no header skipping. Format it as `%08X` for lookups. Only
the CRC ever leaves the client, and only implicitly, as the image path.

### 1.5 Label URL from an entry, WebP rule and fallbacks

```rust
// art/jobs.rs:154-162
fn image(base, fetch, path) {
    if let Some(stem) = path.strip_suffix(".png") {          // only when the path ends in exactly ".png"
        if let Some(bytes) = got(fetch, &format!("{base}{stem}.webp"))? { return Ok(Some(bytes)); }
    }
    got(fetch, &format!("{base}{path}"))                      // then the path as named
}
```

`got` (`jobs.rs:146-152`) turns any *non-lost* error (a 4xx other than 408/429, or `Download`/`Bad`) into "not there",
so the PNG is tried next. A *lost* error (`Offline`, `Clock`, `NoWifi`, which includes 408, 429 and 5xx through
`status_fail`, `jobs.rs:255-260`) aborts at once and the PNG is **not** tried.

Cart Studio's rule is slightly different (`web/libretro.js:57-71`): it replaces `/\.png$/` with `.webp`, and **only a
404** falls through to the PNG. Any other non-OK status throws. Use slot-mini's rule.

Kind fallback (`label_for`, `jobs.rs:183-202`): try the wanted kind (the background fetch wants `Real`,
`jobs.rs:427`) and then the other kind. For each kind, skip it if there is no path, no bytes, or the bytes do not
decode. The first one that produces a label wins. `studio_prints` (`jobs.rs:212-232`) instead fetches **both** kinds
independently, with no cross-fallback, and offers whichever exist.

Live check (2026-12-03), with a GBA `support-texture` chosen from the index:

| Request | Result |
|---|---|
| `HEAD …/GBA/support-texture/<CRC>.webp` | 200, `content-type: image/webp`, `content-length: 22674`, ETag, `last-modified: Sat, 31 Oct 2026`, no cache-control |
| `GET` same, with `Origin: https://example.github.io` | 200, `cache-control: max-age=14400`, `cf-cache-status: MISS`, **no ACAO**. Body is `RIFF…WEBP`, **VP8 (lossy), 333×171, no alpha** |
| `HEAD …/GBA/support-texture/<CRC>.png` (the path the index names) | **404** `text/plain` |

Comment in the source: "slot's index names PNGs; the host serves WebP beside each one" (`jobs.rs:154`). In practice
the PNG fallback is dead on the live host. Keep it for other hosts, such as a local mirror.

### 1.6 Variants: logo vs real, and `fetch_example_*.png`

- **Real** (`support-texture`): the scan becomes a full-bleed label (§2.5).
- **Logo** (`wheel`): the logo is composed onto a generated ground (§2.6).
- **`assets/fetch_example_real.png` / `fetch_example_logo.png`** (both 528×273 RGB PNG) are **not** fetched from the
  service. They are slot's own sample art for an example cart, "Apotris". In slot they are drawn side by side on the
  "fetch art" choice screen, so the user can choose whether background fetching prefers real labels or logo labels
  (`reference/slot/crates/slot/src/fetch_faces.rs:45-61`, `reference/slot/crates/slot/src/app.rs:12212-12236`
  `draw_fetch_choice`). slot-mini has no such screen. It uses them only as **test fixtures**: the fake host serves
  them as `labels/real.png` and `logos/logo.png` (`reference/slot-mini/crates/slot-mini/tests/label_service.rs:17-34`,
  `art/jobs.rs:467,495-500`), as fixture SD labels (`crates/slot-mini/src/fixture.rs:178-193`), and in golden parity
  (`docs/DESIGN-PARITY.md:76-79`). They are GPL repo assets and make good fixtures for our own port and golden
  tests, but they say nothing about the protocol.

---

## 2. slot-mini's client behaviour

### 2.1 Index caching

`load` (`art/jobs.rs:77-114`):

1. Read `App/slot-mini/cache/art/index.json`. If it parses, also read `index.etag` (`jobs.rs:31,78-89`).
2. `GET` with that ETag (`jobs.rs:91`).
3. **200**: parse the body. If it does not parse, fall back to the cached index (or fail with `Bad` if there is
   none). Otherwise delete `index.etag`, atomically write `index.json`, and write the new ETag only if the JSON was
   saved (`jobs.rs:92-106`). Writes use a temp file and a rename (`make.rs:105-125,181-184`).
4. **304**: use the cache and mark it "answered". With no cache this is `Bad` (`jobs.rs:108-111`).
5. **Error**: use the cache, "not answered", or fail if there is none (`jobs.rs:112`).

The index **identity** is `etag <ETag>`, or `crc <crc32 of body>` when there is no usable ETag (`jobs.rs:65-70`).

### 2.2 The miss memo (`labels.memo`)

`art/memo.rs` stores the host, the index identity, the time of the last check, and per ROM
`(size, mtime) → crc, miss?` (`memo.rs:1-17`). It avoids re-reading ROMs and re-asking about known misses:

- If every wanted cart is a known miss and the host answered within **24 h** (`FRESH_SECS`, `memo.rs:28`;
  `fresh`, `memo.rs:126-129`; a clock that has gone backwards is never fresh), nothing is asked at all
  (`jobs.rs:402-404`).
- A different index identity or host clears all misses but keeps the CRCs. A different host also clears `checked`
  (`see_index`, `memo.rs:137-150`).
- A cached index used while the host is away does **not** count as a check (`jobs.rs:407-410`, test at 793-809).
- A miss is recorded only when the index has no entry, or the entry's images were refused or undecodable
  (`jobs.rs:426-435`). Network loss and 408/429/5xx are never recorded as misses (`jobs.rs:436-441`, test at 865-872).

### 2.3 Jobs, concurrency, retries, timeouts

- **Background fetch** (`fetch_missing`, `jobs.rs:342-459`) runs on one thread spawned once per launch, when the
  service is on and Wi-Fi is up (`crates/slot-mini/src/app.rs:1475-1497`). It handles carts **one at a time,
  sequentially**: only carts with no label, skipping any whose `Labels/<SYS>/<stem>.png` already exists
  (`jobs.rs:384-395`, checked again per cart at 416-419). For each cart it looks up the CRC → `label_for(Real)` →
  `make::write_new`, which **never replaces** an existing file (`make.rs:127-138`). Each landed label is sent back to
  the UI, which rebuilds the shelf only when the shelf is showing (`app.rs:1500-1515`). It **stops at the first lost
  error** (`jobs.rs:436-441`).
- **Studio "label printer"** (`studio_prints`, `jobs.rs:212-232`) runs on its own thread when the user opens the
  printer (`crates/slot-mini/src/studio_ui.rs:276-305`). It loads the index (ETag) and fetches real and logo.
- slot (upstream) runs the bulk fetch with **`FETCH_THREADS = 3`** workers that share a cursor and stop when one
  reports a lost error (`reference/slot/crates/slot/src/art/jobs.rs:17,238-296`). Cart Studio caps browser requests
  with `limiter(4)` (`web/studio.js:46`, `web/libretro.js:24-45`).
- **Retries:** none anywhere. The next launch, or the next printer open after `Failed`, is the retry
  (`studio_ui.rs:277`).
- **Timeouts** (`jobs.rs:33-35,234-241`): connect 10 s, index request 15 s overall, image downloads 60 s overall. Body
  limit 16 MiB. `User-Agent: slot-mini/<version>`.
- **Error mapping** (`jobs.rs:243-277`): TLS errors mentioning `Expired`/`NotValidYet` become `Clock`, other transport
  errors become `Offline`. HTTP 408/429/5xx become `Offline`, any other status becomes `Download`. A truncated or
  oversized image body becomes `Offline`, and a truncated index body becomes `Download`.

### 2.4 What the user sees

- Background fetch: nothing on failure. It logs `slot-mini: label service: {e:?}` to stderr (`app.rs:1492-1494`).
  Labels simply appear.
- Printer (`studio_ui.rs:33-42,115-116,1012-1019`; `studio_view.rs:508-512`):
  - service off: "Make labels in Cart Studio" / "studio.slot-cfw.fyi"
  - no Wi-Fi: "Label Printer needs Wi-Fi"
  - in progress: "Printing..."
  - error: **"No Connection"**
  - nothing found: "No Art Found", or "No New Labels" when the found labels duplicate what is worn
- Applying a printed label replaces the file only on an explicit user action. The previous label is first kept in
  `cache/art/studio/existing.png` (`make.rs:140-175`).

### 2.5 Real label: the exact processing (we must match it)

`make::real_label(bytes, cart.platform)` = `Label::full(&as_png(bytes)?, platform).png()` (`art/make.rs:71-73`):

1. **`as_png`** (`make.rs:47-69`): bytes starting `RIFF` are decoded with **`image-webp` 0.2.4** (`WebPDecoder`; RGBA if
   `has_alpha()`, otherwise RGB) and re-encoded as PNG (`make.rs:35-45`). Bytes starting `FF D8` are JPEG
   (`jpeg-decoder` 0.3.2; RGB24 or L8 only). Anything else is passed through as-is, on the assumption that it is a
   PNG.
2. **Decode** (`reference/slot-mini/crates/slot-mini-ui/src/art.rs:70-104`): `png` 0.17.16 with
   `normalize_to_color8` (palette expanded, 16-bit stripped), a 64 MiB limit, and expansion to RGBA (grey is
   replicated, missing alpha becomes 255). An **`eXIf` orientation** found before IDAT is honoured (`orient`).
3. **Size** by the **cart's** platform (`house_label.rs:18-29`): GBA/GBAV **1280×661**, GB/GBC **1024×901**.
4. **Cover crop + box filter** (`art.rs:18-63`). With source `sw×sh` and target `w×h`:
   - `scale = max(w/sw, h/sh)` (f32); `ox = (sw - w/scale)/2`; `oy = (sh - h/scale)/2`
   - for each target pixel (x, y): the footprint is `x0 = ox + x/scale`, `x1 = ox + (x+1)/scale` (the same for y).
     Take the unweighted mean of every source pixel in `[floor(x0) clamped to 0..sw-1, max(ceil(x1), xa+1) clamped
     to sw)` × the same for y, per channel and **including alpha, on straight (non-premultiplied) values**, rounded
     as `(sum + n/2) / n`.
   - All of this is f32 arithmetic. Port it literally (f32, same operation order), or pixels at the edges of the
     footprints will drift. Live real labels are about 333×171 and are **upscaled** about 3.87× for GBA, so the
     result is a blocky near-nearest image with occasional 2-pixel averages. That is expected.
5. **Flatten** (`house_label.rs:396-415`): `c = (c*a + 127)/255` for R, G and B (composited over black), then
   `a = 255`.
6. **Encode** (`house_label.rs:450-477`): 8-bit **RGB** PNG with the `png` crate's default compression and filter,
   and **no** tEXt chunk for real labels.

### 2.6 Logo label

`logo_label` (`make.rs:75-85`):

- `deep` = `look.ground` when there is a sure look; otherwise `stops(fallback_hue(stem), logo_luma(wheel)).0`
  (`make.rs:87-92`).
  - `fallback_hue` is FNV-1a 64 over `clean_label(stem)`, modulo 360 (`slot-mini-ui/src/hue.rs:24-31`).
  - `logo_luma` is the mean Rec.709 luma of pixels with α ≥ 200, or 255 when there are none (`hue.rs:74-93`).
  - `stops` (`house_label.rs:39-57`) gives a light ground for dark logos (< 110) and a deep one otherwise, with
    hues 45–75° shifted to 38°.
- `Label::from_png` → `compose` (`house_label.rs:203-249`):
  - Gradient from `deep` to `pale_for(deep)`, with `t = 0.88·x/w + 0.12·y/h` (`house_label.rs:63-80`).
  - Optional band strip, measured inside the visible well (`shown`, `house_label.rs:157-201`).
  - The logo is trimmed to pixels with α ≥ 16 (`trim`, `house_label.rs:82-96`), premultiplied, then fitted into a
    box of width 920/1280·w and height 423/640·h. A tall logo is top-aligned at 70/640·h; a wide one is centred on
    320/640·h (`placement`, `house_label.rs:98-109`). It is drawn with **tiny-skia 0.11.4 `FilterQuality::Bicubic`**.
- `png()` writes RGB with a tEXt chunk `slot-label` = `logo rrggbb` (the deep colour) (`house_label.rs:450-477`).
  slot-mini's own text label uses `text rrggbb` (`house_label.rs:302-317`).

### 2.7 Where it is saved

`Labels/<GBA|GB|GBC>/<stem>.png` at the SD root (`make.rs:99-103`). The index cache and memo go in
`App/slot-mini/cache/art/` (`jobs.rs:31`). The SD layout is another researcher's topic.

---

## 3. CORS status (observed 2026-12-03)

| Request | Result |
|---|---|
| `GET /index.json` (no Origin) | 200, `vary: Origin`, no `access-control-*` |
| `GET /index.json`, `Origin: https://example.github.io` | 200, `vary: Origin`, **no `Access-Control-Allow-Origin`** |
| `OPTIONS /index.json`, `Origin: https://example.github.io`, `ACR-Method: GET`, `ACR-Headers: if-none-match` | **403** `text/html`, `vary: Origin` |
| `HEAD /index.json`, `Origin: https://studio.slot-cfw.fyi` | 200, **`access-control-allow-origin: https://studio.slot-cfw.fyi`**, no `access-control-expose-headers` |
| `GET` label `.webp`, `Origin: https://example.github.io` | 200, no ACAO |

Implications:

1. The host has a **CORS origin allowlist**, and Cart Studio's origin is on it. That is why Cart Studio can call
   `fetch` directly with no proxy (`web/libretro.js:47-71`; its comment says "whatever serves it has to allow the
   read"). Our GitHub Pages origin is not on it, so in the browser both `fetch(index.json)` and the image fetches
   reject with a `TypeError`. (`<img>` would display, but canvas readback would be tainted.)
2. Any request with `If-None-Match` set by script is non-simple and needs a preflight, which the host refuses with
   403 for other origins. Even an allowed origin could not read `ETag` from JS, because there is no
   `Access-Control-Expose-Headers`.
3. The index is not edge-cached and has no `Cache-Control`. Images get `max-age=14400` on GET.
4. **Options:** (a) ask slot's author to add the app's Pages origin to the allowlist, ideally also allowing
   `If-None-Match` and exposing `ETag`. This needs no infrastructure and is the polite route. (b) Use the optional
   proxy below. Make the art host a setting either way, so (a) and (b) are both just URLs.
5. A JS `TypeError` from `fetch` cannot tell CORS refusal apart from being offline. Use `navigator.onLine` as a hint
   in the message (§5.2).

---

## 4. Proxy design (`proxy/`, Cloudflare Worker)

### 4.1 Behaviour

- **Methods:**
  - `GET` and `HEAD` are forwarded.
  - `OPTIONS` is **answered by the Worker and never forwarded**. It is needed because the client sends
    `If-None-Match`.
  - Anything else gets `405` with `Allow: GET, HEAD, OPTIONS`.
- **Routes** (path only; any query string → 400; matching is exact and case-sensitive):
  - `^/index\.json$`
  - `^/(GB|GBC|GBA)/(support-texture|wheel)/([0-9A-F]{8}|[a-z0-9]{1,80}(?:-[a-z0-9]{1,80}){0,20})\.(webp|png)$`. Allow
    all three platforms whatever the cart's platform, because aliases cross folders (§1.3). Reject `NDS/` and
    `box-3D/`, which this app does not need. Also reject `..`, `%`-encodings and double slashes, since the regex on
    `new URL(req.url).pathname` already excludes them.
  - Everything else → `404` with a tiny `text/plain` body.
- **Upstream:** `env.UPSTREAM` (default `https://art.slot-cfw.fyi`, trailing slash normalised the same way as
  `base_url`). Build a **fresh** `Request(UPSTREAM + path)` that carries only `Accept`, a fixed
  `User-Agent: cart-art-proxy` and, when revalidating, `If-None-Match`. Never forward client headers: no cookies, no
  `CF-Connecting-IP`, no UA, no Origin.
- **Cache (Workers Cache API, `caches.default`):**
  - The cache key is the upstream URL as a bare `GET` with no headers. The store is origin-neutral; CORS headers are
    added per response after the lookup.
  - Before `put`, strip `Set-Cookie`, the upstream `Vary`, and any `access-control-*`, then set our own
    `Cache-Control`.
  - TTLs:
    - `index.json`: edge `s-maxage=3600`. To the browser send `Cache-Control: no-cache` and let the client
      revalidate with the ETag; it is cheap.
    - Images: edge `s-maxage=604800` (7 days); browser `max-age=86400`. Paths are content-keyed by CRC and rarely
      change.
    - Upstream **404**: cache for 1 h (`s-maxage=3600`) with a tiny body. The client's WebP → PNG fallback generates
      them, and the PNGs are always 404 today.
    - **Never cache** 5xx, 408 or 429. Pass them through as `502`/`503` with `Retry-After` if one was present.
  - Use `ctx.waitUntil(cache.put(...))`. Only cache `200` (and the 404 stub). Do not `put` a `HEAD`; answer a `HEAD`
    from a cached GET, or forward it as a `HEAD`.
- **ETag and 304:** keep the upstream `ETag` and `Last-Modified`. On a request with `If-None-Match`, look up the
  cache **without** conditional headers. If the cached `ETag` matches (weak comparison; a list is allowed), the Worker
  returns `304` itself with `ETag`, `Cache-Control` and CORS headers. Do this explicitly rather than relying on the
  Cache API's implicit conditional handling, so it is testable. On a cache miss, revalidate upstream with the
  client's `If-None-Match`: an upstream 304 passes through, and an upstream 200 is cached and returned (or turned
  into a 304 if it matches).
- **CORS:**
  - `env.ALLOWED_ORIGINS` is a comma-separated exact-match list, e.g. `https://<owner>.github.io,http://localhost:5173`.
    `*` is allowed but not the default, because it turns the Worker into a public hotlink relay.
  - Matching origin: `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Expose-Headers: ETag`.
  - Preflight: `Access-Control-Allow-Methods: GET, HEAD`, `Access-Control-Allow-Headers: If-None-Match`,
    `Access-Control-Max-Age: 86400`, status 204.
  - An OPTIONS from a disallowed origin gets `403` with no CORS headers.
  - Never `Allow-Credentials`.
  - Requests without an `Origin` header (curl, `<img>`) are served without CORS headers; that is harmless.
- **Size limits:** reject an upstream `Content-Length` over the cap with 502, and enforce the cap while streaming
  through a counting `TransformStream`.
  - `index.json` ≤ 16 MiB (slot-mini's `DOWNLOAD_LIMIT`; it is 2.3 MB today).
  - Images ≤ 4 MiB (22 KB today).
- **Content-type check:**
  - `index.json` must be `application/json`.
  - `.webp` must be `image/webp`; `.png` must be `image/png`.
  - Anything else → 502 and not cached.
- **Timeouts:** wrap the upstream fetch in an `AbortSignal.timeout`: 15 s for the index and 60 s for images, matching
  slot-mini.
- **Privacy:** no `console.log` of requests; set `[observability] enabled = false`; no Logpush; no KV/D1. Responses add
  `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: cross-origin`.

### 4.2 Shape

```
proxy/
  wrangler.toml
  package.json          (devDeps: wrangler; tests run with the repo's Vitest)
  src/index.ts          export default { fetch(req, env, ctx) { return handle(req, env, { fetch, cache: caches.default, waitUntil: p => ctx.waitUntil(p) }) } }
  src/handle.ts         pure: handle(req, env, deps) -> Response   (all logic, injectable fetch/cache)
  test/handle.test.ts
  README.md             what it is, deploy steps, privacy statement
```

```toml
# proxy/wrangler.toml
name = "cart-art-proxy"
main = "src/index.ts"
compatibility_date = "2026-12-01"
workers_dev = true
# routes = [{ pattern = "art-proxy.example.com", custom_domain = true }]   # optional, see 4.4

[vars]
UPSTREAM = "https://art.slot-cfw.fyi"
ALLOWED_ORIGINS = "https://<owner>.github.io,http://localhost:5173"

[observability]
enabled = false
```

### 4.3 Testing (recommendation: plain Vitest with mocked fetch)

- **Recommended:** keep every behaviour in `handle(req, env, deps)` and test it with the repo's existing **Vitest** in
  Node. Node has the global `Request`, `Response`, `Headers` and `ReadableStream`. Use a `vi.fn()` mock `fetch` and a
  20-line `Map`-backed fake cache (`match`/`put`). No new dependencies and fast. Cases:
  - Route table (allowed and rejected paths, query strings, NDS, box-3D, traversal).
  - Methods: 405, and OPTIONS allowed or forbidden.
  - CORS: exact origin, `Vary`, expose `ETag`.
  - Cache hit and miss.
  - 304 from cache and from upstream.
  - 404 negative cache; 5xx not cached.
  - Size cap, both by header and by stream.
  - Wrong content type.
  - Timeout.
  - Upstream URL is built from `UPSTREAM`, and no client headers are forwarded (assert on the mock's `Request`).
- `@cloudflare/vitest-pool-workers` (Miniflare/workerd) gives the real runtime and real `caches.default`. However, it
  pulls in a workerd binary and pins Vitest versions, and it has historically lagged Vitest majors. The repo is on
  Vitest 5 (`docs/DECISIONS.md` D1). It is not worth it for a ~150-line Worker.
- Add an optional manual smoke test: `npx wrangler dev`, then `curl -i -H 'Origin: http://localhost:5173'
  localhost:8787/index.json`.

### 4.4 Deploy

```sh
cd proxy
npm ci
npx wrangler login                 # once, opens the browser
npx wrangler deploy                # → https://cart-art-proxy.<account>.workers.dev
# change settings without editing the file:
npx wrangler deploy --var ALLOWED_ORIGINS:https://me.github.io --var UPSTREAM:https://art.slot-cfw.fyi
npx wrangler tail                  # only while debugging; nothing is logged by default
```

Then set the app's "Art host" to the Worker URL. The free plan (100k requests/day) is ample for personal use.
**Verify:** Cloudflare has documented that Cache API writes are no-ops in some contexts, such as dashboard
previews and, historically, `*.workers.dev`. If `cf-cache-status`/our own `X-Cache: HIT` never appears on
`workers.dev`, attach a custom domain (the `routes` line above). The proxy still works correctly without the cache;
it is just less polite.

---

## 5. Browser client design

### 5.1 Settings (persisted locally)

- `art.enabled`: boolean, default **on**.
- `art.host`: URL string. Default `https://art.slot-cfw.fyi/`, which will fail CORS from Pages today. A build-time
  `VITE_ART_HOST` can point the default at the project's deployed proxy. Normalise it with `base_url`'s rule. Accept
  `http://localhost` for development.
- Show the normalised host, and offer a "Test" button that performs the index fetch below.

### 5.2 Reachability and disabling

- The first index fetch is the probe; do not send a separate HEAD.
- On a `TypeError`, a non-JSON body, a parse failure or a non-2xx/304 status, mark the feature **unavailable for this
  session**, disable the online-label actions, and show one line:
  - `navigator.onLine === false`: "Online labels are unavailable: you're offline."
  - otherwise: "Online labels are unavailable: <host> can't be read from this page (it may block other sites). Set a
    proxy in Settings."
- If a cached index exists, keep offering it for already-indexed carts. Mark it stale and do not record misses, as in
  `jobs.rs:112` and `407-410`.
- The rest of the app is unaffected.

### 5.3 Index cache (IndexedDB)

- Store `{host, etag, fetchedAt, checkedAt, body}` per normalised host. The body can be the raw JSON text, or a
  compact parsed `Map<crc, {real, logo, look}>`; ~2.3 MB is fine.
- Request with `fetch(host + 'index.json', { cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {} })`.
  With a manual conditional header and `no-store`, the browser hands the `304` to script.
  - `304`: reuse the stored copy and update `checkedAt`.
  - `200`: parse first, then replace atomically. Keep the old copy if the new one fails to parse.
- Read the ETag with `res.headers.get('ETag')`. This needs the proxy's `Expose-Headers`. Without an ETag, use the
  CRC32 of the body as the identity (`jobs.rs:65-70`).
- Revalidate at most once per page session on first use. Before checking again, wait 24 h when every remaining cart is
  a known miss (`FRESH_SECS`).
- Store misses per `(host, identity, crc)` and drop them when the identity changes (`see_index`). Build the CRC map
  exactly as slot-mini does (sorted keys, aliases last-wins, §1.3), and parse `look` exactly as `index.rs:73-100`.

### 5.4 Fetching labels

- Fetch only on explicit actions: "Fetch label" for one cart and "Fetch missing for the selected carts". Never fetch
  on load.
- Use a shared limiter with **at most 4 requests in flight** (Cart Studio's `limiter(4)`; slot uses 3 threads). Each
  request counts, including the WebP → PNG pair.
- For an image, apply the WebP-then-PNG rule exactly as `jobs.rs:154-162` (a non-lost failure of the WebP tries the
  PNG). For a cart, apply Real then Logo as `label_for` (`jobs.rs:183-202`). The single-cart printer view can offer
  both, as `studio_prints` does.
- Treat a network error, 408, 429 or 5xx as "lost": abort the whole queue (`AbortController`), record no misses, and
  show "Couldn't reach the art host; try again later." Treat any other 4xx as a miss for that cart.
- Use timeouts via `AbortSignal.timeout`: 15 s for the index, 60 s per image.
- Reject bodies over 16 MiB (index) or 4 MiB (images).
- Turn the image into a label with the **ported Rust (WASM)** `as_png → Label::full / Label::from_png → png()`.
  - Use `image-webp` **0.2.4** for decoding, not the browser's decoder. libwebp's lossy (VP8) upsampling and rounding
    are not guaranteed to match `image-webp`, and the output must match the device byte for byte.
  - Use `png` 0.17.16 with the same defaults to make byte-identical PNGs.
- Send nothing but the paths. No ROM bytes and no file names are sent; the CRC appears only as the path segment.

### 5.5 Never overwrite user labels

- Keep a `source` on each cart's label: `upload | sd-import | online | text`.
- An online result fills only carts with **no** label, or with `source === 'online'` or `'text'`. This is the
  equivalent of `write_new` (`make.rs:127-138`), and bulk "fetch missing" skips carts that already have one, as
  `jobs.rs:386-391` does.
- For a cart with an `upload` or `sd-import` label, a single-cart fetch shows the result as a **preview**. Applying it
  asks "Replace your label with the online one?" and keeps the previous label for undo (the equivalent of
  `keep_existing`, `make.rs:140-158`). Bulk actions never ask; they skip.

---

## 6. Things for the lead to verify or decide

1. **The `.png` paths in the index are 404 on the live host.** Only `.webp` exists (one sample checked). The
   WebP-first rule is load-bearing.
2. **Studio origin allowlist:** `studio.slot-cfw.fyi` gets CORS and our Pages origin does not. Asking slot's author to
   allowlist the app (and expose `ETag`) could make the proxy unnecessary. slot-mini's own brief originally said to
   keep the service "off by default, until its author approves third-party use"
   (`reference/slot-mini/PROMPT.md:70`). slot-mini now ships it on, but asking first is the polite course for a
   public web app and for a public proxy.
3. **Alias precedence:** slot-mini lets slug `crcs` aliases override top-level CRC keys (12 live CRCs), and Cart Studio
   does the reverse. Match slot-mini.
4. **WebP decoding parity:** decode with `image-webp` 0.2.4 in WASM; do not use `createImageBitmap`.
5. **Upscaling:** live real labels are small (333×171) and `cover_rgba`'s box filter upscales them about 3.9× into a
   blocky image. That is the device's behaviour, not a bug to fix.
6. The **index is not edge-cached** upstream (`cf-cache-status: DYNAMIC`, no `Cache-Control`), so each full download
   costs the origin 2.3 MB. ETag revalidation and a proxy edge cache matter.
7. Check the Cache API on `workers.dev` before relying on it; use a custom domain if writes are ignored.
8. The licensing of the label images (scans of commercial labels, plus logos) is unknown. The proxy relays and caches
   them, so a public proxy is a redistribution question; a personal one is less so. Say this in `proxy/README.md`.
