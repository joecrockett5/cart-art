// The app end to end on a synthetic SD card (e2e/sdcard.ts), with the real renderer, store, ingest and exporter.
// Every test runs under the network guard: nothing may leave the origin.

import { readFile } from 'node:fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test } from './network-guard';
import { installCard, makeSdCard, type SdCard } from './sdcard';
import { firstPixel, pngInfo, readZip } from './zip';

const CART_COUNT = 7;

test.beforeEach(async ({ page }) => {
  // Downloads go through `<a download>` so Playwright sees them (the save picker can't be driven).
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
});

async function openCard(page: Page, sd: SdCard = makeSdCard()): Promise<SdCard> {
  await page.goto('./');
  await installCard(page, sd);
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
  return sd;
}

const cell = (page: Page, stem: string) =>
  page.getByRole('gridcell', { name: new RegExp(`^${escape(stem)}, `) });

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function bytes(download: Download): Promise<Buffer> {
  return readFile((await download.path())!);
}

async function openEditor(page: Page, stem: string) {
  await cell(page, stem)
    .getByRole('button', { name: `Edit ${stem}` })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('opens an SD card: every cart, Unicode names, imports and skips', async ({ page }) => {
  const sd = await openCard(page);
  for (const { stem, system } of sd.carts) {
    await expect(cell(page, stem)).toHaveAttribute('aria-label', new RegExp(`, ${system}, `));
  }
  // The Unicode name came through whole (a real file, a real header: no warning badge).
  await expect(cell(page, 'Épsilon Colour').locator('.badge.warn')).toHaveCount(0);
  // The SD label, the user shell line and the slot-mini shell line were imported.
  for (const stem of ['Alpha Quest (Synthetic)', 'Gamma Puzzle (World)', 'Delta.Blocks', 'Zeta Dual']) {
    await expect(cell(page, stem)).toHaveAttribute('aria-label', /, imported$/);
  }
  await expect(cell(page, 'Beta Racer [!]')).toHaveAttribute('aria-label', /, default$/);
  // The zipped ROM is listed as skipped; the Imgs/ folder is ignored.
  await page.getByText(/^Show the (file|\d+ files)$/).click();
  await expect(page.getByText('SDCARD/Roms/GBA/zipped.zip')).toBeVisible();
  await expect(page.getByText('ignored.png')).toHaveCount(0);

  // Thumbnails are drawn by the renderer: each card's canvas gets non-transparent pixels.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            [...document.querySelectorAll<HTMLCanvasElement>('.thumb canvas')].filter((c) => {
              if (!c.width || !c.height) return false;
              const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
              for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) return true;
              return false;
            }).length,
        ),
      { timeout: 60_000 },
    )
    .toBe(CART_COUNT);
});

test('edits persist across a reload and the folder reopens', async ({ page }) => {
  await openCard(page);

  let dialog = await openEditor(page, 'Beta Racer [!]');
  await dialog.getByRole('radio', { name: 'Glitter' }).click();
  await expect(dialog.getByRole('button', { name: 'Undo shell edits' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Beta Racer [!]')).toHaveAttribute('aria-label', /, edited$/);

  dialog = await openEditor(page, 'Alpha Quest (Synthetic)');
  await dialog.getByRole('button', { name: 'Use text label' }).click();
  await expect(dialog.getByRole('button', { name: 'Reset to imported' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.reload();
  await page.getByRole('button', { name: 'Reopen SDCARD' }).click();
  await expect(page.getByRole('gridcell')).toHaveCount(CART_COUNT, { timeout: 30_000 });
  await expect(cell(page, 'Beta Racer [!]')).toHaveAttribute('aria-label', /, edited$/);
  await expect(cell(page, 'Alpha Quest (Synthetic)')).toHaveAttribute('aria-label', /, edited$/);

  dialog = await openEditor(page, 'Beta Racer [!]');
  await expect(dialog.getByRole('radio', { name: 'Glitter' })).toBeChecked();
  await page.keyboard.press('Escape');
  dialog = await openEditor(page, 'Alpha Quest (Synthetic)');
  await dialog.getByRole('button', { name: 'Reset to imported' }).click();
  await expect(dialog.getByRole('button', { name: 'Reset to imported' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Alpha Quest (Synthetic)')).toHaveAttribute('aria-label', /, imported$/);
});

test('downloads one cart as a 1000×1000 RGBA PNG', async ({ page }) => {
  await openCard(page);
  const dialog = await openEditor(page, 'Épsilon Colour');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Épsilon Colour.png');
  expect(pngInfo(await bytes(download))).toEqual({ width: 1000, height: 1000, colourType: 6 });
});

test('a smaller image size applies to the preview, the PNG and the zip, and is remembered', async ({
  page,
}) => {
  await openCard(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByLabel('Image size').selectOption('256');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toHaveCount(0);

  const dialog = await openEditor(page, 'Épsilon Colour');
  await expect(dialog.getByText('256 × 256 PNG, transparent background')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(pngInfo(await bytes(download))).toEqual({ width: 256, height: 256, colourType: 6 });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Select all' }).click();
  const [zip] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.getByRole('button', { name: `Download ${CART_COUNT} PNGs` }).click(),
  ]);
  for (const e of readZip(await bytes(zip)))
    expect(pngInfo(e.data), e.name).toEqual({ width: 256, height: 256, colourType: 6 });

  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByLabel('Image size')).toHaveValue('256');
});

test('a background colour fills the PNG, Transparent clears it, and it is remembered', async ({ page }) => {
  await openCard(page);
  const openSettings = async () => {
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    return { settings, hex: settings.getByLabel('Background', { exact: true }) };
  };
  const save = async (settings: Locator) => {
    await settings.getByRole('button', { name: 'Save' }).click();
    await expect(settings).toHaveCount(0);
  };

  let { settings, hex } = await openSettings();
  await expect(hex).toHaveValue('');
  await hex.fill('nope');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('alert')).toContainText('Enter a hex colour');
  await hex.fill('#1A2B3C');
  await save(settings);

  let dialog = await openEditor(page, 'Épsilon Colour');
  await expect(dialog.getByText('1000 × 1000 PNG, #1a2b3c background')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  const png = await bytes(download);
  expect(pngInfo(png)).toEqual({ width: 1000, height: 1000, colourType: 6 });
  expect(firstPixel(png)).toEqual([0x1a, 0x2b, 0x3c, 255]);
  await page.keyboard.press('Escape');

  ({ settings, hex } = await openSettings());
  await expect(hex).toHaveValue('#1a2b3c');
  await settings.getByRole('button', { name: 'Transparent' }).click();
  await expect(hex).toHaveValue('');
  await save(settings);
  dialog = await openEditor(page, 'Épsilon Colour');
  await expect(dialog.getByText('1000 × 1000 PNG, transparent background')).toBeVisible();
  await page.keyboard.press('Escape');

  ({ settings, hex } = await openSettings());
  await hex.fill('abc');
  await save(settings);
  await page.reload();
  ({ hex } = await openSettings());
  await expect(hex).toHaveValue('#aabbcc');
});

test('downloads the selection as a zip with GBA/, GB/ and GBC/ folders', async ({ page }) => {
  const sd = await openCard(page);
  await page.getByRole('button', { name: 'Select all' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.getByRole('button', { name: `Download ${CART_COUNT} PNGs` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('carts.zip');
  const entries = readZip(await bytes(download));
  expect(entries.map((e) => e.name).sort()).toEqual(
    sd.carts.map((c) => `${c.system}/${c.stem.normalize('NFC')}.png`).sort(),
  );
  for (const e of entries)
    expect(pngInfo(e.data), e.name).toEqual({ width: 1000, height: 1000, colourType: 6 });
});

test('exports a Labels/ zip with the shell edits', async ({ page }) => {
  await openCard(page);
  const dialog = await openEditor(page, 'Beta Racer [!]');
  await dialog.getByRole('radio', { name: 'Clear' }).click();
  await expect(dialog.getByRole('button', { name: 'Undo shell edits' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Export Labels/ zip…' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export zip' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('slot-labels.zip');
  const entries = readZip(await bytes(download));
  const shell = entries.find((e) => e.name === 'Labels/cart_shell.txt');
  expect(shell, 'Labels/cart_shell.txt').toBeDefined();
  const lines = shell!.data.toString('utf8').split('\n');
  expect(lines.some((l) => /^Beta Racer \[!\] = .*\bclear\b/.test(l))).toBe(true);
  // The SD card's own line is kept, so merging the zip into Labels/ loses nothing.
  expect(lines.some((l) => /^Delta\.Blocks = /.test(l))).toBe(true);
  for (const e of entries) expect(e.name.startsWith('Labels/')).toBe(true);
});

test('works from the keyboard alone', async ({ page }) => {
  await openCard(page);
  // Opening the folder hands focus to the grid's first card, not the page.
  const first = page.getByRole('gridcell').first();
  await expect(first).toBeFocused();

  await page.keyboard.press('ArrowRight');
  const second = page.locator('[role="gridcell"][data-index="1"]');
  await expect(second).toBeFocused();
  await page.keyboard.press('Space');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Edit the selected carts' })).toContainText('1 selected');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByRole('region', { name: 'Edit the selected carts' })).toContainText('2 selected');

  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // Focus is inside the dialog and stays there.
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the grid.
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('gridcell');

  await page.keyboard.press('Control+a');
  await expect(page.getByRole('region', { name: 'Edit the selected carts' })).toContainText(
    `${CART_COUNT} selected`,
  );
});

/** Presses Tab until the focused element matches `selector` (and, if given, has exactly the text `text`). */
async function tabTo(page: Page, selector: string, text?: string, max = 80) {
  for (let i = 0; i < max; i++) {
    const hit = await page.evaluate(
      ([sel, t]) => {
        const a = document.activeElement;
        return !!a?.matches(sel!) && (t === undefined || a.textContent?.trim() === t);
      },
      [selector, text] as const,
    );
    if (hit) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${selector} ${text ?? ''}`);
}

const activeTag = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a ? `${a.tagName.toLowerCase()}${a instanceof HTMLInputElement ? `[${a.value}]` : ''}` : 'none';
  });

test('edits and downloads from the keyboard alone', async ({ page }) => {
  await openCard(page);
  await cell(page, 'Gamma Puzzle (World)').focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  // Arrow keys walk the Finish radios; focus stays on them while each edit is saved.
  await tabTo(page, 'input[type="radio"][value="solid"]:checked');
  const finish = await page.evaluate(() => (document.activeElement as HTMLInputElement).name);
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: 'Undo shell edits' })).toBeVisible();
  expect(await activeTag(page)).toMatch(/^input\[/);
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate((n) => (document.activeElement as HTMLInputElement).name === n, finish))
    .toBe(true);
  const chosen = await page.evaluate(() => (document.activeElement as HTMLInputElement).value);
  await expect(dialog.locator(`input[type="radio"][value="${chosen}"]`)).toBeChecked();

  // A label button that disables itself once used hands focus to its neighbour, not to the page.
  await tabTo(page, 'button', 'Use text label');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Use text label' })).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const a = document.activeElement;
        return a instanceof HTMLButtonElement && !a.disabled && !!a.closest('[role="dialog"]');
      }),
    )
    .toBe(true);

  await tabTo(page, 'button', 'Download PNG');
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toBe('Gamma Puzzle (World).png');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(cell(page, 'Gamma Puzzle (World)')).toHaveAttribute('aria-label', /, edited$/);
});
