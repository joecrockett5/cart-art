// The export Worker's work, as plain functions (docs/ARCHITECTURE.md §8). `worker.ts` only wires `serve` to the
// Worker scope and the WASM engine; tests call these directly with a fake engine.

import type { RenderEngine } from '../render/api';
import type { ExportReport } from '../services';
import type { Settings } from '../types';
import type { FileItem, FromWorker, ImageItem, ToWorker, WorkerScopeLike } from './protocol';
import { ZipLimitError, ZipWriter, type ZipSink } from './zip';

export type PngEngine = Pick<RenderEngine, 'png'>;

export interface ZipRun<T> {
  next: () => Promise<T | null>;
  sink: ZipSink;
  onProgress: (done: number) => void;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Render each cart and store it under its name. A cart that fails to render is skipped and reported. */
export async function writeImagesZip(
  engine: PngEngine,
  settings: Settings,
  run: ZipRun<ImageItem>,
): Promise<ExportReport> {
  const zip = new ZipWriter(run.sink);
  const report: ExportReport = { written: 0, skipped: [], warnings: [] };
  let done = 0;
  for (let item = await run.next(); item; item = await run.next()) {
    try {
      if (zip.has(item.name)) throw new Error(`another cart is already saved as ${item.name}`);
      const png = engine.png(item.spec, settings);
      await zip.add(item.name, png);
      report.written++;
    } catch (e) {
      if (e instanceof ZipLimitError) throw e;
      report.skipped.push({ id: item.id, reason: `couldn't render: ${message(e)}` });
    }
    run.onProgress(++done);
  }
  await zip.finish();
  return report;
}

/** Store each file as it is (the `Labels/` zip). */
export async function writeFilesZip(run: ZipRun<FileItem>): Promise<ExportReport> {
  const zip = new ZipWriter(run.sink);
  const report: ExportReport = { written: 0, skipped: [], warnings: [] };
  let done = 0;
  for (let item = await run.next(); item; item = await run.next()) {
    try {
      await zip.add(item.name, item.bytes);
      report.written++;
    } catch (e) {
      if (e instanceof ZipLimitError) throw e;
      report.skipped.push({ id: item.id, reason: message(e) });
    }
    run.onProgress(++done);
  }
  await zip.finish();
  return report;
}

/**
 * Serve one export job on a Worker scope: wait for `images` or `labels`, pull items until `end`, post chunks,
 * progress and the report. The engine is loaded only for images.
 */
export function serve(scope: WorkerScopeLike, loadEngine: () => Promise<PngEngine>): void {
  let waiting: ((item: ImageItem | FileItem | null) => void) | null = null;
  const post = (m: FromWorker, transfer?: Transferable[]) => scope.postMessage(m, transfer);
  const next = <T extends ImageItem | FileItem>(): Promise<T | null> =>
    new Promise((resolve) => {
      waiting = resolve as (item: ImageItem | FileItem | null) => void;
      post({ type: 'pull' });
    });
  const sink: ZipSink = (bytes) => post({ type: 'chunk', bytes }, [bytes.buffer as ArrayBuffer]);

  async function start(m: Extract<ToWorker, { type: 'images' | 'labels' }>): Promise<void> {
    const onProgress = (done: number) => post({ type: 'progress', done, total: m.total });
    try {
      const report =
        m.type === 'images'
          ? await writeImagesZip(await loadEngine(), m.settings, { next: next<ImageItem>, sink, onProgress })
          : await writeFilesZip({ next: next<FileItem>, sink, onProgress });
      post({ type: 'done', report });
    } catch (e) {
      post({ type: 'error', message: message(e) });
    }
  }

  scope.onmessage = (event) => {
    const m = event.data;
    if (m.type === 'images' || m.type === 'labels') {
      void start(m);
    } else {
      const resolve = waiting;
      waiting = null;
      resolve?.(m.type === 'item' ? m.item : null);
    }
  };
}
