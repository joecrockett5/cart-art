# slot cart art

Turn a folder of Game Boy, Game Boy Color and Game Boy Advance ROMs into **transparent PNG cartridge images** (1000×1000, or
smaller if you choose), drawn exactly like the carts in [slot](https://github.com/BrandonKowalski/slot) and
[slot-mini](https://github.com/joecrockett5/slot-mini), for emulator frontends that accept custom art.

**Use it:** <https://joecrockett5.github.io/cart-art/>. It runs entirely in your browser; there is nothing to
install.

![The library: a synthetic SD card's carts, four selected, with the bulk edit bar](docs/screenshots/bulk.png)

## What it does

- **Reads a folder of ROMs.** Open a slot-mini SD card (`Roms/GBA`, `Roms/GB`, `Roms/GBC`), a slot card
  (`Games/<SYS>`), a folder with `GBA/`, `GB/` and `GBC/` inside, or a plain folder of `.gba`, `.gb` and `.gbc` files.
  Each ROM's header gives its title, game code and default shell, exactly as slot-mini reads them.
- **Imports what is already on the card.** Labels in `Labels/<SYS>/<name>.png` and shell choices in
  `cart_shell.txt` are imported and shown as the device shows them. Labels that the device would reject (a broken
  PNG, or a name that matches no ROM) are listed, not silently used.
- **Draws every cart the way the device does.** The renderer is a Rust port of slot-mini's cart code, compiled to
  WebAssembly. At the device's own size its output is pixel-identical to slot-mini's (checked in CI). At 1000 px it
  uses slot's vector cart outlines with the device's painted shells.
- **Lets you change each cart.** Shell colour (presets, automatic, or any colour), finish (solid, clear or glitter),
  GB/GBC shape (notched or rounded), and the label: the card's, an image you upload and crop, an online label, or
  the text label.
- **Edits many carts at once.** Select carts with the mouse or keyboard and set the shape, colour or finish for all
  of them, fetch missing labels, or download them together.
- **Exports:**
  - one cart as `<name>.png`;
  - many carts as a zip with `GBA/`, `GB/` and `GBC/` folders;
  - a `Labels/` zip in slot's format (label PNGs plus `cart_shell.txt`) to merge back into the SD card, so the
    device shows your edits too.
- **Remembers your work.** Edits, uploaded labels and settings are kept in the browser (IndexedDB). In Chrome and
  Edge the last folder can be reopened without picking it again (not in a private window, where you pick it again).

![The editor: a live 1000×1000 preview beside the shell and label controls](docs/screenshots/editor.png)

<details><summary>Dark mode</summary>

![The library in dark mode](docs/screenshots/library-dark.png)

</details>

The screenshots use the synthetic ROMs and generated labels from the test suite.

## How to use it

1. Open <https://joecrockett5.github.io/cart-art/> in a desktop browser. Chrome and Edge work best (they can
   reopen a folder later); Firefox and Safari use the browser's folder upload instead.
2. Click **Open ROMs folder** and choose your SD card's root, or any folder of ROMs, or drag the card onto the page.
   In Firefox and Safari, drag the card in: their folder upload gives up on a card's hidden macOS folders. Choose
   the card itself, not its `Roms/` folder, so that its labels and shell colours are read too. Zipped ROMs aren't
   supported and are listed as skipped.
3. Click a cart (or press Enter on it) to open the editor. Changes show in the preview at once and are saved.
4. To change many carts, select them (click, Shift+click, Ctrl/Cmd+A, or Space on the keyboard) and use the bar
   that appears.
5. Download one cart from the editor (**Download PNG**), or select carts (Ctrl/Cmd+A for all) and use **Download**
   in the bar. Use
   **Export Labels/ zip…** to take your labels and shells back to the device: unzip it into the card's root and
   merge it with the `Labels/` folder already there (don't replace the folder).

**Settings** set the output: the image size (1000, 800, 600, 512, 400, 300, 256 or 200 px square), how much of the
image the cart fills, padding, the drop shadow, and the background. The background is transparent unless you enter a
hex colour (such as `#ffffff`) to fill it. Every PNG is square with the cart centred; the cart is drawn directly at the size you choose, so it looks the same at every size. The `Labels/` export
is not affected.

**Keyboard:** arrow keys move through the grid, Space selects, Shift+Space selects a range, Enter opens the editor,
Ctrl/Cmd+A selects everything, and Escape closes dialogs.

## Privacy

Everything runs in your browser and there is no server. **Your ROMs are never uploaded.** The app reads file names
and headers locally and keeps its data in your browser's storage. There is no tracking, analytics, CDN or web font.

The only network requests it ever makes, apart from loading the site itself, are to an online label host, and only
if you set one up (below). Those requests carry only the CRC32 checksum of a ROM, never its name or contents. The
end-to-end tests fail on any other request.

## Online labels

slot's art service (`art.slot-cfw.fyi`) has label images keyed by each ROM's CRC. The browser can't read it from
this site directly, because the service only allows its own site to read it (CORS), so **online labels are off by
default**. To turn them on you need a small proxy:

1. Deploy [`proxy/`](proxy/README.md), a Cloudflare Worker (the free plan is plenty). It relays only the label
   index and CRC-keyed label images, adds CORS headers for the origins you allow, and logs nothing.
2. In the app, open **Settings** and set **Art host** to the Worker's URL (for example
   `https://cart-art-proxy.<you>.workers.dev`).

Then use **Fetch online** in the editor or **Fetch missing labels** for a selection. A label you imported or uploaded
is never replaced without asking. If the host can't be reached, the app says so and everything else keeps working.

**Self-hosting the proxy, in short** (details in [`proxy/README.md`](proxy/README.md)):

- **Cloudflare Workers:** set `ALLOWED_ORIGINS` in `proxy/wrangler.toml` to the site's origin (for example
  `https://<you>.github.io`), then run `npx wrangler deploy` in `proxy/`.
- **Any Node 22.18+ host:** `ALLOWED_ORIGINS=https://<you>.github.io node proxy/src/node.ts`, behind HTTPS. It keeps
  an in-memory cache and listens on `127.0.0.1:8787` (`HOST` and `PORT` change that).
- The proxy forwards nothing about you: no cookies, referrer, IP address or user agent. It and the art host only ever
  see a CRC in a URL path.
- To make your proxy the default for everyone using your build, build the site with `VITE_ART_HOST` set to its URL.
  A saved Settings value takes precedence.

**Before you host a public proxy:** the licence of the label images is unknown. A proxy that anyone can use
redistributes them. Keep `ALLOWED_ORIGINS` to the sites you run.

## Self-hosting the site

The site is static. To build your own copy:

```bash
git clone --recurse-submodules https://github.com/joecrockett5/cart-art
cd cart-art
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
npm run wasm
npm run build          # writes dist/
```

Serve `dist/` from any static host. The build uses relative paths, so it works from a sub-folder. Two build-time
settings are read from the environment:

- `VITE_ART_HOST`: the default art host (your proxy's URL). Users can still change it in Settings.
- `BASE_PATH`: the base URL if relative paths don't suit your host (default `./`).

To deploy your fork to GitHub Pages, enable Pages with **Source: GitHub Actions** in the repository settings; every
push to `main` then runs CI and deploys (`.github/workflows/pages.yml`).

## Development

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for setup and the checks to run before a PR. Design notes are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and decisions in [`docs/DECISIONS.md`](docs/DECISIONS.md).

```bash
npm run dev            # local dev server (needs npm run wasm first)
cargo test --workspace # renderer, including the parity gates against slot-mini
npm test               # unit tests
npm run e2e            # Playwright, on a synthetic SD card
```

Tests use synthetic ROMs built in the test setup. Never commit ROMs or label art you don't have the right to share.

## Credits and licence

slot cart art is GPL-3.0-or-later. See [`LICENSE`](LICENSE).

The cart renderer is ported from [slot-mini](https://github.com/joecrockett5/slot-mini), and the cart art comes
from [slot](https://github.com/BrandonKowalski/slot) by Brandon Kowalski. Both are GPL-3.0. Bundled fonts and images,
with their licences, are listed in [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md).

Game Boy, Game Boy Color and Game Boy Advance are trademarks of Nintendo. This project is not affiliated with
Nintendo.
