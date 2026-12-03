// Messages between the main thread (`client.ts`) and the export Worker (`worker.ts`, `run.ts`).
// docs/ARCHITECTURE.md §8: `{type:'images'|'labels'}` in, `{type:'progress'|'chunk'|'done'|'error'}` out.
//
// Items are pulled: the worker asks for one (`pull`) when it is ready for it, so the main thread reads one label
// from IndexedDB at a time and a library of hundreds of carts never sits in memory on either side. Chunks are
// transferred to the main thread, which writes them to the file before it answers the next pull.

import type { CartSpec } from '../render/api';
import type { ExportReport } from '../services';
import type { Settings } from '../types';

/** One cart to render into the images zip. */
export interface ImageItem {
  id: string;
  /** Zip entry name, e.g. `GBA/Pokemon - Emerald Version (USA).png`. */
  name: string;
  spec: CartSpec;
}

/** One file to store as it is (the `Labels/` zip). */
export interface FileItem {
  id: string;
  name: string;
  bytes: Uint8Array;
}

export type ToWorker =
  | { type: 'images'; settings: Settings; total: number }
  | { type: 'labels'; total: number }
  | { type: 'item'; item: ImageItem | FileItem }
  | { type: 'end' };

export type FromWorker =
  | { type: 'pull' }
  | { type: 'progress'; done: number; total: number }
  | { type: 'chunk'; bytes: Uint8Array }
  | { type: 'done'; report: ExportReport }
  | { type: 'error'; message: string };

/** The part of a Worker (or a test double) the client uses. */
export interface WorkerLike {
  postMessage(message: ToWorker): void;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

/** The part of a DedicatedWorkerGlobalScope (or a test double) the worker uses. */
export interface WorkerScopeLike {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
}
