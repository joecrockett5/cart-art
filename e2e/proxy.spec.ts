// Online labels through the real label proxy (brief §8: "Online labels work through the proxy and fail gracefully
// without it. No ROM bytes are ever sent."). The browser talks to proxy/src/handle.ts, run in-process as a Node
// HTTP server (proxy/src/node.ts), which relays to a local stand-in for slot's art host that sends no CORS headers
// (e2e/proxy-server.ts). Nothing leaves 127.0.0.1.

import { request as httpRequest } from 'node:http';
import { crc32 } from 'node:zlib';
import type { Page, Request } from '@playwright/test';
import { test as guarded, expect } from './network-guard';
import { startProxyChain, type ProxyChain, type UpstreamRequest } from './proxy-server';
import { gradientPng, installCard, makeSdCard, type SdCard } from './sdcard';

const hex = (n: number) => n.toString(16).toUpperCase().padStart(8, '0');
const crcOf = (sd: SdCard, rel: string) => hex(crc32(Buffer.from(sd.files[rel]!, 'base64')));
const BETA = 'Roms/GBA/Beta Racer [!].gba';

const test = guarded.extend<{ sd: SdCard; chain: ProxyChain; beta: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a fixture needs from this pattern.
  sd: async ({}, use) => use(makeSdCard()),
  beta: async ({ sd }, use) => use(crcOf(sd, BETA)),
  chain: async ({ baseURL, beta }, use) => {
    const chain = await startProxyChain(new URL(baseURL!).origin, {
      index: { [beta]: { 'support-texture': `GBA/support-texture/${beta}.png` } },
      files: { [`GBA/support-texture/${beta}.png`]: gradientPng(320, 165, [200, 40, 40], [40, 40, 200]) },
    });
    await use(chain);
    await chain.stop();
  },
  // The network guard lets the page reach the proxy and nothing else (`URL.host` carries the port).
  allowedHosts: async ({ chain }, use) => use([chain.host]),
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
});

/** Sets Settings → Art host to the proxy (saving tests it at once), then opens the card. */
async function openWithProxy(page: Page, sd: SdCard, chain: ProxyChain) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Art host').fill(chain.url);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await installCard(page, sd);
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(7, { timeout: 30_000 });
}

const cell = (page: Page, stem: string) =>
  page.getByRole('gridcell', { name: new RegExp(`^${stem.replace(/[[\]().]/g, '\\$&')}, `) });

async function openEditorFor(page: Page, stem: string) {
  await cell(page, stem)
    .getByRole('button', { name: `Edit ${stem}` })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The headers Node's fetch (undici) sends on its own, plus the three handle.ts sets. Nothing else may appear. */
const UPSTREAM_HEADERS = [
  'accept',
  'accept-encoding',
  'accept-language',
  'connection',
  'host',
  'if-none-match',
  'sec-fetch-mode',
  'user-agent',
];

function expectCleanUpstream(log: UpstreamRequest[], sd: SdCard, paths: RegExp) {
  expect(log.length).toBeGreaterThan(0);
  const all = JSON.stringify(log);
  for (const rel of Object.keys(sd.files)) {
    const stem = rel
      .split('/')
      .at(-1)!
      .replace(/\.[^.]+$/, '');
    expect(all, `upstream saw "${stem}"`).not.toContain(stem);
  }
  for (const r of log) {
    expect(r.method, r.url).toBe('GET');
    expect(r.url, r.url).toMatch(paths);
    expect(r.url, r.url).not.toContain('?');
    expect(r.bodyBytes, r.url).toBe(0);
    expect(
      Object.keys(r.headers).filter((h) => !UPSTREAM_HEADERS.includes(h)),
      r.url,
    ).toEqual([]);
    expect(r.headers['user-agent'], r.url).toBe('cart-art-proxy');
  }
}

test('fetches a label through the proxy; the art host sees only CRC-keyed GETs', async ({
  page,
  sd,
  beta,
  chain,
  baseURL,
}, testInfo) => {
  const toProxy: Request[] = [];
  const corsHeaders: (string | undefined)[] = [];
  page.context().on('request', (r) => {
    if (r.url().startsWith(chain.url)) toProxy.push(r);
  });
  page.context().on('response', (r) => {
    if (r.url().startsWith(chain.url)) corsHeaders.push(r.headers()['access-control-allow-origin']);
  });
  await openWithProxy(page, sd, chain);

  const dialog = await openEditorFor(page, 'Beta Racer [!]');
  await dialog.getByRole('button', { name: 'Fetch online' }).click();
  await expect(dialog.getByRole('img', { name: /Online label for Beta Racer/ })).toBeVisible({
    timeout: 30_000,
  });
  await dialog.getByRole('button', { name: 'Use this label' }).click();
  await expect(dialog.getByRole('img', { name: /Online label/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Beta Racer [!]')).toHaveAttribute('aria-label', /, online$/);

  // The page asked the proxy for nothing but the index and this cart's CRC-keyed label, and could read the answers.
  const paths = new RegExp(`^/(index\\.json|GBA/support-texture/${beta}\\.(webp|png))$`);
  expect(toProxy.length).toBeGreaterThan(0);
  for (const r of toProxy) {
    expect(r.method(), r.url()).toBe('GET');
    expect(r.postData(), r.url()).toBeNull();
    expect(new URL(r.url()).search, r.url()).toBe('');
    expect(new URL(r.url()).pathname, r.url()).toMatch(paths);
  }
  expect(corsHeaders.length).toBeGreaterThan(0);
  for (const h of corsHeaders) expect(h).toBe(new URL(baseURL!).origin);

  // The art host saw the same: GETs with no query, no body, no ROM names and no browser headers.
  expectCleanUpstream(chain.upstream, sd, paths);
  expect(chain.upstream.map((r) => r.url)).toEqual([
    '/index.json',
    `/GBA/support-texture/${beta}.webp`,
    `/GBA/support-texture/${beta}.png`,
  ]);
  await testInfo.attach('upstream-requests.json', {
    body: JSON.stringify(chain.upstream, null, 2),
    contentType: 'application/json',
  });
  if (process.env.PROXY_E2E_LOG) console.log(JSON.stringify(chain.upstream, null, 2));
});

/** A request straight to the proxy from Node, `path` sent as written (no URL normalisation). */
function raw(
  chain: ProxyChain,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: Buffer } = {},
) {
  const { port } = new URL(chain.url);
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>(
    (resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers }));
        },
      );
      req.on('error', reject);
      req.end(opts.body);
    },
  );
}

test('the proxy refuses anything outside its allowlist without asking the art host', async ({
  sd,
  chain,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const asPage = { Origin: origin };
  const romBytes = Buffer.from(sd.files[BETA]!, 'base64');

  const refused: [string, Parameters<typeof raw>[2], number][] = [
    ['/', { headers: asPage }, 404],
    ['/secret.txt', { headers: asPage }, 404],
    ['/GBA/../secret.txt', { headers: asPage }, 404],
    ['/GBA/support-texture/../../index.json?x', { headers: asPage }, 400],
    ['/index.json?rom=Beta%20Racer', { headers: asPage }, 400],
    ['/NDS/support-texture/0123ABCD.png', { headers: asPage }, 404],
    ['/GBA/box-3D/0123ABCD.png', { headers: asPage }, 404],
    ['/GBA/wheel/Beta%20Racer.png', { headers: asPage }, 404],
    ['/GBA/support-texture/0123ABCD.PNG', { headers: asPage }, 404],
    ['/GBA/support-texture/%30123ABCD.png', { headers: asPage }, 404],
    ['//127.0.0.1/index.json', { headers: asPage }, 400],
    ['http://127.0.0.1/index.json', { headers: asPage }, 400],
    ['/index.json', { method: 'POST', headers: asPage, body: romBytes }, 405],
    ['/index.json', { method: 'PUT', headers: asPage, body: romBytes }, 405],
    ['/index.json', { headers: { Origin: 'https://evil.example' } }, 403],
    ['/index.json', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }, 403],
  ];
  for (const [path, opts, status] of refused) {
    const res = await raw(chain, path, opts);
    expect(res.status, `${opts?.method ?? 'GET'} ${path}`).toBe(status);
    expect(res.headers['cache-control'], path).toBe('no-store');
  }
  // Each of those was answered by the proxy itself.
  expect(chain.upstream).toEqual([]);

  // A request with a body is answered and its connection closed, so the upload is not read to the end.
  const post = await raw(chain, '/index.json', { method: 'POST', headers: asPage, body: romBytes });
  expect(post.headers.connection).toBe('close');

  // The preflight the app's revalidation needs is answered by the proxy too.
  const pre = await raw(chain, '/index.json', {
    method: 'OPTIONS',
    headers: {
      ...asPage,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'if-none-match',
    },
  });
  expect(pre.status).toBe(204);
  expect(pre.headers['access-control-allow-origin']).toBe(origin);
  expect(pre.headers['access-control-allow-headers']).toBe('If-None-Match');
  expect(chain.upstream).toEqual([]);

  // An allowed path without an Origin (an <img>, curl) is served without CORS, but says it varies by Origin so a
  // cached copy is never reused for the page's CORS fetch.
  const plain = await raw(chain, '/index.json');
  expect(plain.status).toBe(200);
  expect(plain.headers['access-control-allow-origin']).toBeUndefined();
  expect(plain.headers.vary).toBe('Origin');
  expect(chain.upstream.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /index.json']);
});

test('with the proxy stopped, online labels fail with a clear message and the rest works', async ({
  page,
  sd,
  chain,
}) => {
  await openWithProxy(page, sd, chain);
  await chain.stopProxy();

  // Fetching a label: a plain message in the editor; the cart keeps its label.
  let dialog = await openEditorFor(page, 'Beta Racer [!]');
  await dialog.getByRole('button', { name: 'Fetch online' }).click();
  await expect(dialog.getByRole('alert')).toContainText("Couldn't reach the art host; try again later.", {
    timeout: 30_000,
  });
  await expect(dialog.getByRole('img', { name: /Online label/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Beta Racer [!]')).not.toHaveAttribute('aria-label', /, online$/);

  // Settings → Test names the host and the likely causes.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Test' }).click();
  const status = page.getByRole('dialog').getByRole('status');
  await expect(status).toContainText(`${chain.url} can't be read from this page`);
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Everything else still works: a single download.
  dialog = await openEditorFor(page, 'Zeta Dual');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Zeta Dual.png');

  // The art host was only asked for the index, while the proxy was up.
  expect(chain.upstream.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /index.json']);
});
