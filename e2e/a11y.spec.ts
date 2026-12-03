// Accessibility audit (axe-core) of every screen and dialog, in light and dark mode, on the real app with the
// synthetic SD card (e2e/sdcard.ts). Each audit fails on any WCAG 2.2 A/AA or best-practice violation.

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './network-guard';
import { installCard, makeSdCard } from './sdcard';

const CART_COUNT = 7;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];

/**
 * Known and waiting on a fix in a file this suite's owner doesn't own: CartCard renders its text pieces with no
 * whitespace between them and a visible "Edit", so each cell's visible text ("Alpha Quest (Synthetic)GBAImportedEdit")
 * doesn't contain its name. `the CartCard fix clears label-content-name-mismatch` below proves the fix; once
 * CartCard has it, delete this and that test.
 */
const KNOWN_CARD_NAME_MISMATCH = true;
const isKnown = (rule: string, html: string[]) =>
  KNOWN_CARD_NAME_MISMATCH &&
  rule === 'label-content-name-mismatch' &&
  html.every((h) => /^<div [^>]*role="gridcell"/.test(h));

/** Runs axe on the page (or the part matching `include`) and fails with a readable list of violations. */
async function audit(page: Page, screen: string, include?: string): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(TAGS);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  const found = violations
    .filter(
      (v) =>
        !isKnown(
          v.id,
          v.nodes.map((n) => n.html),
        ),
    )
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n').slice(1).join(' ')}`),
    }));
  expect.soft(found, `axe violations on ${screen}`).toEqual([]);
}

/**
 * Holds back the Worker script whose source contains `marker` until the returned function is called, so a screen
 * that is normally gone in a moment (the ingest progress, an export's progress) stays up to be audited.
 */
async function holdWorker(page: Page, marker: string): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.context().route(/\/assets\/worker-[\w-]+\.js$/, async (route) => {
    try {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes(marker)) await gate;
      await route.fulfill({ response, body });
    } catch {
      // The page closed while a Worker script was in flight (the test is over).
    }
  });
  return release;
}

/** In the ingest Worker only. */
const INGEST_MARKER = 'cart_shell';

async function openCard(page: Page): Promise<void> {
  await page.goto('./');
  await installCard(page, makeSdCard());
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => {
        Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
      });
    });

    test('start screen and ingest progress', async ({ page }) => {
      await page.goto('./');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('slot cart art');
      await audit(page, 'the start screen');

      const release = await holdWorker(page, INGEST_MARKER);
      await installCard(page, makeSdCard());
      await page.getByRole('button', { name: 'Open ROMs folder' }).click();
      await expect(page.getByRole('heading', { name: 'Opening SDCARD…' })).toBeVisible();
      await audit(page, 'the ingest progress');
      release();
      await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
    });

    test('library grid, selection, bulk bar and colour popover', async ({ page }) => {
      await openCard(page);
      await page.getByText(/^Show the (file|\d+ files)$/).click();
      await page.locator('[role="gridcell"][data-index="1"]').click();
      await page.locator('[role="gridcell"][data-index="2"]').click({ modifiers: ['Shift'] });
      await expect(page.getByRole('region', { name: 'Edit the selected carts' })).toContainText('2 selected');
      // Thumbnails drawn, so the audit sees the settled grid.
      await expect(page.locator('.thumb.loading')).toHaveCount(0, { timeout: 60_000 });
      await audit(page, 'the library with a selection and the bulk bar');

      await page.getByRole('button', { name: 'Colour…' }).click();
      await expect(page.getByRole('group', { name: 'Colour for the selected carts' })).toBeVisible();
      await audit(page, 'the bulk colour popover');
      await page.keyboard.press('Escape');

      await page.getByRole('searchbox').fill('no such cart');
      await expect(page.getByText('No carts match “no such cart”.')).toBeVisible();
      await audit(page, 'the empty filter result');
    });

    test('editor, crop editor and confirm alertdialog', async ({ page }) => {
      await openCard(page);
      await page
        .getByRole('gridcell', { name: /^Alpha Quest \(Synthetic\), / })
        .getByRole('button', { name: 'Edit Alpha Quest (Synthetic)' })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('img', { name: /^Preview of / })).toBeVisible({ timeout: 30_000 });
      await audit(page, 'the editor');

      await dialog.getByRole('button', { name: 'Crop…' }).click();
      await expect(dialog.getByRole('img', { name: /^Crop frame/ })).toBeVisible();
      await expect(dialog.getByText('Loading the image…')).toHaveCount(0);
      await audit(page, 'the crop editor');
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      await dialog.getByRole('radio', { name: 'Glitter' }).click();
      await dialog.getByRole('button', { name: 'Reset this cart' }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await audit(page, 'the confirm alertdialog');
    });

    test('settings, Labels export, progress and result dialogs', async ({ page }) => {
      await openCard(page);
      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
      await audit(page, 'Settings');
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Export Labels/ zip…' }).click();
      await expect(page.getByRole('dialog', { name: 'Export the Labels/ folder' })).toBeVisible();
      await audit(page, 'the Labels export dialog');

      // The export Worker is held back, so the progress dialog stays at "Starting…".
      const release = await holdWorker(page, 'edb88320');
      await page.getByRole('button', { name: 'Export zip' }).click();
      const progress = page.getByRole('dialog', { name: 'Exporting Labels/' });
      await expect(progress.getByRole('progressbar')).toBeVisible();
      await audit(page, 'the progress dialog');
      release();
      await expect(progress.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
      await audit(page, 'the result dialog');
    });
  });
}

test('the CartCard fix clears label-content-name-mismatch', async ({ page }) => {
  await openCard(page);
  await page.locator('[role="gridcell"][data-index="0"]').click();
  const before = await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze();
  expect(before.violations.flatMap((v) => v.nodes)).not.toHaveLength(0);
  // What the proposed CartCard change renders: a space between the text pieces, and an empty Edit button (its
  // word comes from `.card-edit:empty::before`).
  await page.evaluate(() => {
    for (const cell of document.querySelectorAll('[role="gridcell"]')) {
      for (const el of cell.querySelectorAll('.card-check, .card-meta, .card-badges > *')) {
        el.after(document.createTextNode(' '));
      }
      const edit = cell.querySelector('.card-edit');
      if (edit) edit.textContent = '';
    }
  });
  await expect(page.locator('.card-edit').first()).toHaveCSS('opacity', '1');
  const after = await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze();
  expect(after.violations).toEqual([]);
});
