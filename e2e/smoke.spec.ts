import { test, expect } from './network-guard';

test('the app loads and makes no off-origin requests', async ({ page, offOrigin }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('slot cart art');
  expect(offOrigin).toEqual([]);
});
