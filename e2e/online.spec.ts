// Online labels against a mocked art host (no real service is contacted): the index and label requests carry
// nothing but CRC-keyed paths, imported labels are never replaced without asking, and an unreachable host fails
// gracefully.

import { crc32 } from 'node:zlib';
import type { Page, Request } from '@playwright/test';
import { expect, test } from './network-guard';
import { gradientPng, installCard, makeSdCard, type SdCard } from './sdcard';

const HOST = 'https://art.mock.test/';
test.use({ allowedHosts: ['art.mock.test'] });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
});

const hex = (n: number) => n.toString(16).toUpperCase().padStart(8, '0');

function crcsOf(sd: SdCard) {
  const crcOf = (rel: string) => hex(crc32(Buffer.from(sd.files[rel]!, 'base64')));
  return { beta: crcOf('Roms/GBA/Beta Racer [!].gba'), alpha: crcOf('Roms/GBA/Alpha Quest (Synthetic).gba') };
}

/** Saves the art host in Settings (which tests it at once), then opens the card. */
async function openWithHost(page: Page, sd: SdCard = makeSdCard()) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Art host').fill(HOST);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await installCard(page, sd);
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(7, { timeout: 30_000 });
}

const cell = (page: Page, stem: string) =>
  page.getByRole('gridcell', { name: new RegExp(`^${stem.replace(/[[\]().]/g, '\\$&')}, `) });

test('fetches a label by CRC and asks before replacing an imported one', async ({ page }) => {
  const requests: Request[] = [];
  page.context().on('request', (r) => {
    if (r.url().startsWith(HOST)) requests.push(r);
  });
  const sd = makeSdCard();
  const crcs = crcsOf(sd);
  await page.route(`${HOST}**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/index.json') {
      return route.fulfill({
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          [crcs.beta]: { 'support-texture': `GBA/support-texture/${crcs.beta}.png` },
          [crcs.alpha]: { 'support-texture': `GBA/support-texture/${crcs.alpha}.png` },
        }),
      });
    }
    if (
      path === `/GBA/support-texture/${crcs.beta}.png` ||
      path === `/GBA/support-texture/${crcs.alpha}.png`
    ) {
      return route.fulfill({
        contentType: 'image/png',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: gradientPng(320, 165, [200, 40, 40], [40, 40, 200]),
      });
    }
    return route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' });
  });
  await openWithHost(page, sd);

  let dialog = await openEditorFor(page, 'Beta Racer [!]');
  await dialog.getByRole('button', { name: 'Fetch online' }).click();
  await expect(dialog.getByRole('img', { name: /Online label for Beta Racer/ })).toBeVisible({
    timeout: 30_000,
  });
  await dialog.getByRole('button', { name: 'Use this label' }).click();
  await expect(dialog.getByRole('img', { name: /Online label/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Beta Racer [!]')).toHaveAttribute('aria-label', /, online$/);

  // An SD-imported label is only replaced after a confirmation.
  dialog = await openEditorFor(page, 'Alpha Quest (Synthetic)');
  await dialog.getByRole('button', { name: 'Fetch online' }).click();
  await expect(dialog.getByText("This would replace the SD card's label.")).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Use this label' }).click();
  await expect(page.getByRole('alertdialog', { name: 'Replace your label?' })).toBeVisible();
  await page
    .getByRole('alertdialog', { name: 'Replace your label?' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Alpha Quest (Synthetic)')).toHaveAttribute('aria-label', /, imported$/);

  // Only GETs of the index and CRC-keyed label paths, with no query, body or ROM file names.
  expect(requests.length).toBeGreaterThan(0);
  for (const r of requests) {
    const url = new URL(r.url());
    expect(r.method(), r.url()).toBe('GET');
    expect(r.postData(), r.url()).toBeNull();
    expect(url.search, r.url()).toBe('');
    expect(url.pathname, r.url()).toMatch(
      new RegExp(`^/(index\\.json|GBA/support-texture/(${crcs.beta}|${crcs.alpha})\\.(webp|png))$`),
    );
  }
});

test('an unreachable art host fails gracefully', async ({ page }) => {
  await page.route(`${HOST}**`, (route) => route.abort('connectionrefused'));
  await openWithHost(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Test' }).click();
  const status = page.getByRole('dialog').getByRole('status');
  await expect(status).toContainText(`${HOST} can't be read from this page`);
  await expect(status).not.toContainText('unavailable: Online labels are unavailable');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Everything else still works: a single download.
  const dialog = await openEditorFor(page, 'Zeta Dual');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Zeta Dual.png');
});

async function openEditorFor(page: Page, stem: string) {
  await cell(page, stem)
    .getByRole('button', { name: `Edit ${stem}` })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}
