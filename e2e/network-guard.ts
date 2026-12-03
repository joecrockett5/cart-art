import { test as base, expect } from '@playwright/test';

/**
 * Fails the test on any request that leaves the page's origin, except to hosts in `allowedHosts`
 * (the mocked art host). See .claude/rules/web.md.
 */
export const test = base.extend<{ allowedHosts: string[]; offOrigin: string[] }>({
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
