import { test as base, expect } from '@playwright/test';

/**
 * The test fixtures every e2e test uses.
 *
 * - Each test runs in its own persistent profile, not Playwright's default off-the-record context: the tests'
 *   SD card lives in OPFS, and Playwright's Chromium crashes the whole browser (SIGTRAP) when an off-the-record
 *   profile reads an OPFS directory handle back from IndexedDB, which "Reopen" and every library load do. A real
 *   user's handle is a folder on disk, picked in a normal profile.
 * - Fails the test on any request that leaves the page's origin, except to hosts in `allowedHosts` (the mocked
 *   art host). See .claude/rules/web.md.
 */
export const test = base.extend<{ allowedHosts: string[]; offOrigin: string[] }>({
  context: async (
    { browserName, playwright, launchOptions, baseURL, viewport, deviceScaleFactor, userAgent, locale },
    use,
    testInfo,
  ) => {
    const context = await playwright[browserName].launchPersistentContext(testInfo.outputPath('profile'), {
      ...launchOptions,
      baseURL,
      viewport,
      deviceScaleFactor,
      userAgent,
      locale,
      acceptDownloads: true,
    });
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    await use(context.pages()[0] ?? (await context.newPage()));
  },
  allowedHosts: [[], { option: true }],
  // Automatic, so every test that imports `test` from here is guarded whether or not it names the fixture.
  offOrigin: [
    async ({ page, baseURL, allowedHosts }, use) => {
      const origin = new URL(baseURL!).origin;
      const seen: string[] = [];
      // On the context, so requests from Workers (render, ingest, export) are seen too.
      page.context().on('request', (req) => {
        const url = new URL(req.url());
        if (url.protocol === 'data:' || url.protocol === 'blob:') return;
        if (url.origin === origin) return;
        if (allowedHosts.includes(url.host)) return;
        seen.push(req.url());
      });
      await use(seen);
      expect(seen, 'requests outside the origin and the art host').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
