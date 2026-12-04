// The app in a private window. Chrome's Incognito is an off-the-record profile; every other e2e test runs in a
// persistent profile (network-guard.ts says why). Chromium crashes the whole browser when an off-the-record profile
// reads a folder handle back from IndexedDB (DECISIONS D16), so the app keeps handles in their own store, which only
// "Reopen" reads, and doesn't store one in a window that looks private (web/src/ingest/privacy.ts), so "Reopen" isn't
// offered there.
//
// Both tests run off the record in Playwright's own browser, which crashes on such a read. The storage quota, which
// the app's private-window check reads, is stubbed to look private or not.

import type { Page } from '@playwright/test';
import { expect, test as guarded } from './network-guard';
import { installCard, makeSdCard } from './sdcard';

const test = guarded.extend({
  context: async ({ browser, baseURL, viewport, deviceScaleFactor, userAgent, locale }, use) => {
    const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor, userAgent, locale });
    await use(context);
    await context.close();
  },
});

const GiB = 1024 ** 3;

/** Makes `navigator.storage.estimate()` report this quota on every page load. */
async function stubQuota(page: Page, quota: number): Promise<void> {
  await page.addInitScript((q) => {
    const real = StorageManager.prototype.estimate;
    StorageManager.prototype.estimate = async function (this: StorageManager) {
      return { ...(await real.call(this)), quota: q };
    };
  }, quota);
}

async function openCard(page: Page): Promise<void> {
  await page.goto('./');
  await installCard(page, makeSdCard());
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(7, { timeout: 30_000 });
}

test('in a window that looks private the card opens, and after a reload Reopen is not offered', async ({
  page,
}) => {
  await stubQuota(page, 1 * GiB);
  await openCard(page);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Open ROMs folder' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Reopen/ })).toHaveCount(0);
});

test('off the record, a stored handle does not stop the app loading: only Reopen reads it', async ({
  page,
}) => {
  // A private window the check missed: the handle is stored. Loading the start screen (which reads the library
  // record) must not touch it. Clicking "Reopen" here would crash this browser, which is the miss D16 accepts.
  await stubQuota(page, 100 * GiB);
  await openCard(page);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Reopen SDCARD' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open ROMs folder' })).toBeVisible();
});
