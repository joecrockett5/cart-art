// The app in a private window. Chrome's Incognito is an off-the-record profile; every other e2e test runs in a
// persistent profile (network-guard.ts says why). Here the full Chromium build (`channel: 'chromium'`, the browser
// Incognito runs on) opens the card off the record, and "Reopen" reads the stored folder handle back from IndexedDB.
// Playwright's headless shell crashes on that read off the record; full Chromium does not (DECISIONS D16).

import { expect, test as guarded } from './network-guard';
import { installCard, makeSdCard } from './sdcard';

const test = guarded.extend({
  context: async (
    { playwright, launchOptions, baseURL, viewport, deviceScaleFactor, userAgent, locale },
    use,
  ) => {
    const browser = await playwright.chromium.launch({ ...launchOptions, channel: 'chromium' });
    const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor, userAgent, locale });
    await use(context);
    await browser.close();
  },
});

test('in an off-the-record profile the card opens, and Reopen works after a reload', async ({ page }) => {
  await page.goto('./');
  await installCard(page, makeSdCard());
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(7, { timeout: 30_000 });

  await page.reload();
  await page.getByRole('button', { name: 'Reopen SDCARD' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(7, { timeout: 30_000 });
});
