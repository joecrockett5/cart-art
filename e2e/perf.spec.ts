// Performance on a large library (brief §8: "Opening a folder of 500 synthetic ROMs shows thumbnails within a few
// seconds, and the UI never freezes"; Phase 4 covers 1000). Opens a synthetic card of 1000 ROMs (e2e/bigcard.ts)
// with the real ingest, store and renderer, and measures in the page:
//   - the time from the click to the first grid cell,
//   - the time until every thumbnail in view is drawn,
//   - every main-thread long task (PerformanceObserver `longtask`), with Long Animation Frame script attribution
//     to say what the work was,
// then scrolls the grid to the end and measures the same there. The numbers are logged for the docs.

import type { Page } from '@playwright/test';
import { installBigCard, makeBigCard } from './bigcard';
import { expect, test } from './network-guard';

const CARTS = 1000;

/**
 * Limits, generous enough for a slow CI runner, tight enough to catch a regression: the main thread freezing for a
 * tenth of a second, or the grid waiting on the CRC pass or on every thumbnail. A 4-core container measures
 * 0.65-1.3 s to the grid, 0.8-1.7 s to the thumbnails in view, and no long task in most runs; the longest seen was
 * 65 ms, with another test running beside this one (docs/ARCHITECTURE.md §11).
 */
const LIMITS = {
  gridMs: 8_000,
  thumbsMs: 15_000,
  scrolledThumbsMs: 15_000,
  longTaskMs: 100,
};

interface Task {
  start: number;
  duration: number;
}
interface Frame extends Task {
  blocking: number;
  scripts: { invoker: string; source: string; fn: string; duration: number }[];
}
interface Probe {
  t0: number;
  grid?: number;
  thumbs?: number;
  tasks: Task[];
  frames: Frame[];
  /** Starts a per-frame watch from now: when the first grid cell shows, and when every thumbnail in view is drawn. */
  watch: () => void;
}

declare global {
  interface Window {
    __perf: Probe;
  }
}

/** Installed before the app loads: long tasks and long animation frames, buffered from the start, and `watch`. */
function instrument() {
  const probe: Probe = {
    t0: 0,
    tasks: [],
    frames: [],
    watch() {
      probe.t0 = performance.now();
      probe.grid = probe.thumbs = undefined;
      const tick = () => {
        const now = performance.now();
        const scroller = document.querySelector('.grid-scroll');
        if (scroller && probe.grid === undefined && document.querySelector('[role="gridcell"]'))
          probe.grid = now;
        if (scroller && probe.grid !== undefined) {
          const view = scroller.getBoundingClientRect();
          const inView = [...scroller.querySelectorAll('.thumb')].filter((t) => {
            const r = t.getBoundingClientRect();
            return r.bottom > view.top && r.top < view.bottom;
          });
          if (inView.length > 0 && inView.every((t) => t.classList.contains('ready'))) {
            probe.thumbs = now;
            return;
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
  };
  window.__perf = probe;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) probe.tasks.push({ start: e.startTime, duration: e.duration });
  }).observe({ type: 'longtask', buffered: true });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const f = e as PerformanceEntry & {
          blockingDuration: number;
          scripts: {
            invoker: string;
            sourceURL: string;
            sourceFunctionName: string;
            duration: number;
          }[];
        };
        probe.frames.push({
          start: f.startTime,
          duration: f.duration,
          blocking: f.blockingDuration,
          scripts: f.scripts.map((s) => ({
            invoker: s.invoker,
            source: s.sourceURL.split('/').pop() ?? '',
            fn: s.sourceFunctionName,
            duration: Math.round(s.duration),
          })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // No LoAF in this browser: the long tasks still count.
  }
}

async function waitThumbs(page: Page, limit: number): Promise<{ grid: number; thumbs: number }> {
  await page.waitForFunction(() => window.__perf.thumbs !== undefined, undefined, {
    timeout: limit,
    polling: 100,
  });
  return page.evaluate(() => {
    const p = window.__perf;
    return { grid: (p.grid ?? NaN) - p.t0, thumbs: p.thumbs! - p.t0 };
  });
}

/** Long tasks and long frames that started in [from, to). */
async function longWork(
  page: Page,
  from: number,
  to = Infinity,
): Promise<{ tasks: Task[]; frames: Frame[] }> {
  return page.evaluate(
    ([from, to]) => {
      const p = window.__perf;
      const inWindow = (e: Task) => e.start >= from && e.start < to;
      return { tasks: p.tasks.filter(inWindow), frames: p.frames.filter(inWindow) };
    },
    [from, to] as const,
  );
}

function describe(work: { tasks: Task[]; frames: Frame[] }, t0: number): string[] {
  const lines = work.tasks.map(
    (t) => `  long task ${t.duration.toFixed(0)} ms at +${(t.start - t0).toFixed(0)} ms`,
  );
  for (const f of work.frames.filter((f) => f.blocking > 0)) {
    const scripts = f.scripts
      .filter((s) => s.duration >= 5)
      .map((s) => `${s.invoker} → ${s.fn || '?'} (${s.source}) ${s.duration} ms`)
      .join('; ');
    lines.push(
      `  long frame ${f.duration.toFixed(0)} ms (blocking ${f.blocking.toFixed(0)}) at +${(f.start - t0).toFixed(0)} ms: ${scripts || 'no script attribution'}`,
    );
  }
  return lines;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(instrument);
});

test(`opens ${CARTS} ROMs quickly, draws the thumbnails in view, and never freezes`, async ({ page }) => {
  test.setTimeout(180_000);
  const card = makeBigCard(CARTS);
  await page.goto('./');
  const written = await installBigCard(page, card);

  const t0 = await page.evaluate(() => {
    window.__perf.watch();
    return window.__perf.t0;
  });
  await page.getByRole('button', { name: 'Open ROMs folder' }).click();
  const open = await waitThumbs(page, LIMITS.thumbsMs + 5_000);
  // The card count in the toolbar: every ROM is listed.
  await expect(page.getByText(new RegExp(`${CARTS.toLocaleString('en')} carts`)).first()).toBeVisible();
  // Let the CRC pass run on a while (it competes with the thumbnails) before taking the long tasks.
  await page.waitForTimeout(1_000);
  const openWork = await longWork(page, t0);

  // Scroll to the end in steps (a fast scroll, a page every 50 ms); the watch starts at the last step.
  const [t1, t2] = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('.grid-scroll')!;
    const t = performance.now();
    for (;;) {
      el.scrollTop += el.clientHeight;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    window.__perf.watch();
    return [t, window.__perf.t0];
  });
  const end = await waitThumbs(page, LIMITS.scrolledThumbsMs + 5_000);
  await page.waitForTimeout(500);
  const scrollWork = await longWork(page, t1);
  // The cell with the highest index (the focused card's row stays in the DOM too, after the rows in view).
  const lastCell = await page.evaluate(() => {
    const cells = [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')];
    const last = cells.reduce((a, b) => (Number(b.dataset.index) > Number(a.dataset.index) ? b : a));
    return `${last.dataset.index}: ${last.getAttribute('aria-label')}`;
  });

  const lines = [
    `perf: ${CARTS} ROMs (GBA ${card.count.GBA}, GB ${card.count.GB}, GBC ${card.count.GBC}), written to OPFS in ${written.toFixed(0)} ms`,
    `perf: open → grid ${open.grid.toFixed(0)} ms, → thumbnails in view ${open.thumbs.toFixed(0)} ms`,
    `perf: long tasks while opening: ${openWork.tasks.length}, longest ${Math.max(0, ...openWork.tasks.map((t) => t.duration)).toFixed(0)} ms`,
    ...describe(openWork, t0),
    `perf: scrolled to the end (${((t2 - t1) / 1000).toFixed(1)} s of scrolling), the last thumbnails ${end.thumbs.toFixed(0)} ms after; last cell ${lastCell}`,
    `perf: long tasks while scrolling: ${scrollWork.tasks.length}, longest ${Math.max(0, ...scrollWork.tasks.map((t) => t.duration)).toFixed(0)} ms`,
    ...describe(scrollWork, t1),
  ];
  console.log(lines.join('\n'));
  await test.info().attach('perf.txt', { body: lines.join('\n'), contentType: 'text/plain' });

  expect(open.grid, 'time to the grid (ms)').toBeLessThan(LIMITS.gridMs);
  expect(open.thumbs, 'time to the thumbnails in view (ms)').toBeLessThan(LIMITS.thumbsMs);
  expect(end.thumbs, 'time to the thumbnails at the end (ms)').toBeLessThan(LIMITS.scrolledThumbsMs);
  expect(lastCell, 'the last cart is in the grid').toMatch(new RegExp(`^${CARTS - 1}: GBC Synthetic 0999`));
  const over = [...openWork.tasks, ...scrollWork.tasks].filter((t) => t.duration > LIMITS.longTaskMs);
  expect(
    over.map((t) => Math.round(t.duration)),
    `long tasks over ${LIMITS.longTaskMs} ms`,
  ).toEqual([]);
});
