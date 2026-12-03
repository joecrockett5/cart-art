// Empty and error states on the real app: each failure is forced from outside the app (a stubbed browser API, a
// blocked request, a synthetic card) and the test checks the message says what happened and what to do next.
// Set E2E_SHOTS to a folder to save a screenshot of each state.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './network-guard';
import { gradientPng, installCard, makeSdCard, type SdCard } from './sdcard';

const CART_COUNT = 7;

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS;
  if (dir) await page.screenshot({ path: join(dir, `state-${name}.png`), fullPage: true });
}

const b64 = (s: string) => Buffer.from(s).toString('base64');

/** A card with only the given files (path → text). */
function card(name: string, files: Record<string, string>): SdCard {
  return {
    root: '',
    name,
    carts: [],
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])),
  };
}

async function open(page: Page, sd: SdCard): Promise<void> {
  await page.goto('./');
  await installCard(page, sd);
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
}

async function openSdCard(page: Page): Promise<void> {
  await open(page, makeSdCard());
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
}

const alert = (page: Page) => page.getByRole('alert');

test('a folder with no ROMs says none were found', async ({ page }) => {
  await open(page, card('EMPTY', { 'notes/readme.txt': 'nothing here' }));
  await expect(page.getByRole('heading', { name: 'No ROMs found in EMPTY' })).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, 'no-roms');
});

test('a folder of zipped and unsupported files says why each was skipped', async ({ page }) => {
  await open(
    page,
    card('ZIPPED', {
      'Roms/GBA/Alpha.zip': 'PK',
      'Roms/GB/Beta.zip': 'PK',
      'Roms/GB/Gamma.gba': 'a GBA ROM in the GB folder',
    }),
  );
  const empty = page.locator('section.empty');
  await expect(empty.getByRole('heading', { name: 'No ROMs this app can use in ZIPPED' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(empty).toContainText(
    'The 2 ROMs here are zipped, and zipped ROMs aren’t supported yet. Unzip them, then open the folder again.',
  );
  await expect(empty).toContainText('One other file was skipped; the notice above says why.');
  await expect(page.getByRole('region', { name: 'Skipped files' })).toBeVisible();
  await shot(page, 'zipped');
});

test('without the File System Access API the folder input is used, and the start screen says so', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
  });
  // Playwright's folder upload empties files with non-ASCII names, so this card leaves those out.
  const sd = makeSdCard();
  const root = join(mkdtempSync(join(tmpdir(), 'cart-art-e2e-')), sd.name);
  let carts = 0;
  for (const [rel, data] of Object.entries(sd.files)) {
    if (!/^[\x20-\x7e]+$/.test(rel)) continue;
    if (rel.startsWith('Roms/') && /\.(gba|gbc?)$/.test(rel)) carts++;
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), Buffer.from(data, 'base64'));
  }

  await page.goto('./');
  await expect(page.getByText(/This browser can't keep access to a folder/)).toBeVisible();
  await expect(page.getByText(/nothing is sent anywhere/)).toBeVisible();
  await shot(page, 'no-fsa');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await (await chooser).setFiles(root);
  await expect(page.getByRole('gridcell')).toHaveCount(carts, { timeout: 30_000 });
});

test('storage that is switched off is reported once, with what to do', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException(
        'A mutation operation was attempted on a database that did not allow mutations.',
        'InvalidStateError',
      );
    };
  });
  await page.goto('./');
  await expect(alert(page)).toHaveCount(1);
  await expect(alert(page)).toContainText("This browser isn't letting the app store data");
  await expect(alert(page)).toContainText('did not allow mutations');
  await expect(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await shot(page, 'storage');

  // Opening a folder anyway ends on the start screen with a reason, not on the progress screen.
  await installCard(page, makeSdCard());
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(alert(page)).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Open ROMs folder' })).toBeVisible();
  await shot(page, 'storage-open');
});

test("a renderer that doesn't load is reported once", async ({ page }) => {
  await page.context().route(/\.wasm$/, (route) => route.abort());
  await open(page, makeSdCard());
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
  await expect(alert(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(alert(page)).toContainText("Cart images can't be drawn: the renderer didn't start.");
  await expect(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await shot(page, 'renderer');
});

test('an export that fails part-way says nothing was saved, and throws the partial file away', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const log = { writes: 0, aborted: false, closed: false };
    Object.assign(window, {
      __save: log,
      showSaveFilePicker: async () => ({
        createWritable: async () => ({
          write: async () => {
            if (++log.writes === 2) throw new DOMException('The disk is full.', 'QuotaExceededError');
          },
          close: async () => void (log.closed = true),
          abort: async () => void (log.aborted = true),
        }),
      }),
    });
  });
  await openSdCard(page);
  await page.locator('[role="gridcell"][data-index="0"]').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: /^Download 7 PNGs/ }).click();
  const dialog = page.getByRole('dialog', { name: /^Downloading/ });
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toContainText("The zip wasn't saved.");
  await expect(dialog).toContainText("There's no room left to save this");
  await expect(dialog).toContainText('the part already written was discarded');
  expect(await page.evaluate(() => (window as unknown as { __save: unknown }).__save)).toEqual({
    writes: 2,
    aborted: true,
    closed: false,
  });
  await shot(page, 'export-failed');
});

test('an empty filter result repeats the search', async ({ page }) => {
  await openSdCard(page);
  const systems = page.getByRole('group', { name: 'Show systems' });
  await systems.getByRole('button', { name: /^GB \d/ }).click();
  await systems.getByRole('button', { name: /^GBC \d/ }).click();
  await page.getByRole('searchbox').fill('zelda');
  await expect(page.getByText('No GB or GBC carts match “zelda”.')).toBeVisible();
  await shot(page, 'no-match');
});

test('a remembered folder the browser refuses offers the picker, not a retry', async ({ page }) => {
  await openSdCard(page);
  await page.addInitScript(() => {
    for (const m of ['queryPermission', 'requestPermission']) {
      Object.defineProperty(FileSystemHandle.prototype, m, {
        value: async () => 'denied',
        configurable: true,
      });
    }
  });
  await page.reload();
  await page.getByRole('button', { name: 'Reopen SDCARD' }).click();
  await expect(alert(page)).toContainText(
    "The browser didn't give access to SDCARD again. Choose the folder",
  );
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await shot(page, 'reopen-denied');
  await installCard(page, makeSdCard());
  await page.getByRole('button', { name: 'Choose the folder…' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
  await expect(alert(page)).toHaveCount(0);
});

test('a remembered folder that is gone says it may have moved', async ({ page }) => {
  await openSdCard(page);
  await page.reload();
  await page.evaluate(async () =>
    (await navigator.storage.getDirectory()).removeEntry('SDCARD', { recursive: true }),
  );
  await page.getByRole('button', { name: 'Reopen SDCARD' }).click();
  await expect(alert(page)).toContainText(
    "SDCARD can't be read any more: it may have been moved, renamed or deleted",
    { timeout: 30_000 },
  );
  await expect(page.getByRole('button', { name: 'Choose the folder…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open ROMs folder' })).toBeVisible();
  await shot(page, 'reopen-gone');
});

/** Makes `put` into the given IndexedDB store throw QuotaExceededError while `self.__quota` is set. */
function quotaPatch(storeName: string): string {
  return `(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (self.__quota && this.name === ${JSON.stringify(storeName)}) {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  })();`;
}

test('a full disk when saving a label says so in the editor', async ({ page }) => {
  await page.addInitScript(quotaPatch('blobs'));
  await openSdCard(page);
  await page
    .getByRole('gridcell', { name: /^Beta Racer \[!\], / })
    .getByRole('button', { name: 'Edit Beta Racer [!]' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img', { name: /^Preview of / })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => Object.assign(self, { __quota: true }));
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'label.png',
    mimeType: 'image/png',
    buffer: gradientPng(240, 160, [200, 40, 40], [40, 40, 200]),
  });
  await expect(dialog.getByRole('alert')).toContainText(
    "There's no room left to save this: the disk, or the browser's storage for this site, is full.",
  );
  await expect(dialog.getByRole('alert')).toContainText('The quota has been exceeded.');
  await shot(page, 'quota-editor');
});

test('a full disk while importing SD labels says so', async ({ page }) => {
  // Waits on two changes outside web/src/ui (see the a11y/error-state hand-back): the ingest engine marks a label
  // whose blob can't be stored as "unreadable" instead of stopping, and the ingest Worker drops the error's name.
  test.fail();
  await page.context().route(/\/assets\/worker-[\w-]+\.js$/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const patched = body.includes('cart_shell')
      ? `self.__quota = true;\n${quotaPatch('blobs')}\n${body}`
      : body;
    await route.fulfill({ response, body: patched });
  });
  await open(page, makeSdCard());
  // Today the folder opens and both SD labels are listed as "unreadable".
  await expect(page.getByRole('gridcell').or(alert(page)).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, 'quota-import');
  await expect(alert(page)).toContainText("There's no room left to save this", { timeout: 2_000 });
});
