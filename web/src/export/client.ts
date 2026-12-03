// `ExportApi` on the main thread (docs/ARCHITECTURE.md §8): plans each export, feeds the export Worker one item at a
// time, and writes the chunks it streams back to the file the user chose.

import type { CartSpec, RenderApi } from '../render/api';
import type { ExportApi, ExportProgress, ExportReport, StoreApi } from '../services';
import { openCartArtDb, type CartArtDb, type ImportedLabelRecord, type LibraryId } from '../store/schema';
import type { CartView, Settings, ShellEdit } from '../types';
import { planLabels } from './labels';
import {
  CART_SHELL_ENTRY,
  byPlatformThenStem,
  caseClashWarnings,
  imageEntryName,
  pngFileName,
} from './names';
import type { FileItem, FromWorker, ImageItem, ToWorker, WorkerLike } from './protocol';
import { openSaveSink, type OpenSaveSink, type SaveSink } from './save';
import { postWasm, sharedModule } from '../render/wasm';

export interface ExporterDeps {
  store: Pick<StoreApi, 'load' | 'getBlob'>;
  /** Renders the single-cart PNG (the pool the UI already has warm). */
  render: Pick<RenderApi, 'png'>;
  /** A fresh export Worker per job (`new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})`). */
  createWorker: () => WorkerLike;
  /** Defaults to `openSaveSink` (File System Access where it exists, else a Blob download). */
  save?: OpenSaveSink;
  /** Shell edits by NFC key; defaults to the `edits` store. */
  shellEdits?: (library: LibraryId) => Promise<Map<string, ShellEdit>>;
  /** The card's imported label files; defaults to the `importedLabels` store. */
  importedLabels?: (library: LibraryId) => Promise<ImportedLabelRecord[]>;
}

export const IMAGES_ZIP_NAME = 'carts.zip';
export const LABELS_ZIP_NAME = 'slot-labels.zip';

export function createWorkerDefault(): WorkerLike {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  // The renderer the render Workers already compiled (render/wasm.ts): this one instantiates it instead.
  void sharedModule().then((m) => postWasm(worker, m));
  return worker as unknown as WorkerLike;
}

let dbPromise: Promise<CartArtDb> | undefined;
const db = () => (dbPromise ??= openCartArtDb());

export async function dbShellEdits(library: LibraryId, open = db): Promise<Map<string, ShellEdit>> {
  const out = new Map<string, ShellEdit>();
  for (const r of await (await open()).getAllFromIndex('edits', 'byLibrary', library)) {
    if (r.shell && r.shellKey !== undefined) out.set(r.shellKey, r.shell);
  }
  return out;
}

export async function dbImportedLabels(library: LibraryId, open = db): Promise<ImportedLabelRecord[]> {
  return (await open()).getAllFromIndex('importedLabels', 'byLibrary', library);
}

/** The render spec of a cart: its stored label bytes, the text label, or a bare well. */
export async function specOf(view: CartView, store: Pick<StoreApi, 'getBlob'>): Promise<CartSpec> {
  const { rom, label } = view;
  return {
    system: rom.system,
    stem: rom.stem,
    header: rom.header,
    shell: view.shell,
    label:
      !label || label.kind === 'text'
        ? 'text'
        : label.kind === 'none'
          ? 'none'
          : await store.getBlob(label.art),
  };
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The export was cancelled.', 'AbortError');
}

/**
 * Run one job on a fresh Worker: answer its pulls with `next()`, write its chunks to `sink` in order, and resolve
 * with its report. The Worker is terminated when the job ends, fails or is aborted.
 */
export function runJob<T extends ImageItem | FileItem>(
  worker: WorkerLike,
  start: Extract<ToWorker, { type: 'images' | 'labels' }>,
  next: () => Promise<T | null>,
  sink: SaveSink,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal,
): Promise<ExportReport> {
  return new Promise<ExportReport>((resolve, reject) => {
    let settled = false;
    let chain = Promise.resolve();
    const end = (error: unknown, report?: ExportReport) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
      if (report) resolve(report);
      else reject(error);
    };
    const onAbort = () => end(abortError(signal!));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const handle = async (m: FromWorker) => {
      if (settled) return;
      switch (m.type) {
        case 'pull': {
          const item = await next();
          if (!settled) worker.postMessage(item ? { type: 'item', item } : { type: 'end' });
          break;
        }
        case 'chunk':
          await sink.write(m.bytes);
          break;
        case 'progress':
          onProgress({ done: m.done, total: m.total });
          break;
        case 'done':
          end(undefined, m.report);
          break;
        case 'error':
          end(new Error(m.message));
          break;
      }
    };
    worker.onmessage = (e) => {
      chain = chain.then(() => handle(e.data)).catch((err: unknown) => end(err));
    };
    worker.onerror = (e) => end(new Error(e.message || 'The export worker failed.'));
    worker.postMessage(start);
  });
}

export function createExporter(deps: ExporterDeps): ExportApi {
  const save = deps.save ?? openSaveSink;
  const shellEdits = deps.shellEdits ?? ((l) => dbShellEdits(l));
  const importedLabels = deps.importedLabels ?? ((l) => dbImportedLabels(l));

  async function finish(sink: SaveSink, job: Promise<ExportReport>): Promise<ExportReport> {
    try {
      const report = await job;
      await sink.close();
      return report;
    } catch (e) {
      await sink.abort();
      throw e;
    }
  }

  return {
    async downloadPng(view: CartView, settings: Settings): Promise<void> {
      const sink = await save(pngFileName(view.rom.stem), 'image/png');
      await finish(
        sink,
        (async () => {
          const png = await deps.render.png(await specOf(view, deps.store), settings);
          await sink.write(png);
          return { written: 1, skipped: [], warnings: [] };
        })(),
      );
    },

    async downloadImages(views, settings, onProgress, signal): Promise<ExportReport> {
      signal?.throwIfAborted();
      if (views.length === 0) return { written: 0, skipped: [], warnings: ['No carts are selected.'] };
      const sink = await save(IMAGES_ZIP_NAME, 'application/zip');
      const sorted = [...views].sort((a, b) => byPlatformThenStem(a.rom, b.rom));
      const names = sorted.map((v) => imageEntryName(v.rom.system, v.rom.stem));
      const unread: { id: string; reason: string }[] = [];
      let at = 0;
      const next = async (): Promise<ImageItem | null> => {
        while (at < sorted.length) {
          const view = sorted[at]!;
          const name = names[at++]!;
          try {
            return { id: view.rom.id, name, spec: await specOf(view, deps.store) };
          } catch (e) {
            unread.push({ id: view.rom.id, reason: `couldn't read its label: ${(e as Error).message}` });
          }
        }
        return null;
      };
      const report = await finish(
        sink,
        runJob(
          deps.createWorker(),
          { type: 'images', settings, total: sorted.length },
          next,
          sink,
          (p) => onProgress({ done: Math.min(p.done + unread.length, p.total), total: p.total }),
          signal,
        ),
      );
      if (unread.length > 0) onProgress({ done: sorted.length, total: sorted.length });
      report.skipped.unshift(...unread);
      report.warnings.push(...caseClashWarnings(names));
      return report;
    },

    async downloadLabels(library, onProgress, signal): Promise<ExportReport> {
      signal?.throwIfAborted();
      const [snapshot, edits, imported] = await Promise.all([
        deps.store.load(library),
        shellEdits(library),
        importedLabels(library),
      ]);
      const plan = planLabels({
        library: snapshot.library,
        views: snapshot.views,
        shellEdits: edits,
        importedLabels: imported,
      });
      const total = plan.files.length + (plan.shellText === null ? 0 : 1);
      if (total === 0) {
        return {
          written: 0,
          skipped: plan.skipped,
          warnings: [...plan.warnings, 'Nothing to export: no labels or shell changes.'],
        };
      }
      signal?.throwIfAborted();
      const sink = await save(LABELS_ZIP_NAME, 'application/zip');
      const unread: { id: string; reason: string }[] = [];
      let shellPending = plan.shellText !== null;
      let at = 0;
      const next = async (): Promise<FileItem | null> => {
        if (shellPending) {
          shellPending = false;
          return {
            id: 'cart_shell.txt',
            name: CART_SHELL_ENTRY,
            bytes: new TextEncoder().encode(plan.shellText!),
          };
        }
        while (at < plan.files.length) {
          const f = plan.files[at++]!;
          try {
            return { id: f.id, name: f.name, bytes: await deps.store.getBlob(f.blob) };
          } catch (e) {
            unread.push({ id: f.id, reason: `couldn't read its label: ${(e as Error).message}` });
          }
        }
        return null;
      };
      const report = await finish(
        sink,
        runJob(deps.createWorker(), { type: 'labels', total }, next, sink, onProgress, signal),
      );
      if (unread.length > 0) onProgress({ done: total, total });
      return {
        written: report.written,
        skipped: [...plan.skipped, ...unread, ...report.skipped],
        warnings: [...plan.warnings, ...report.warnings],
      };
    },
  };
}
