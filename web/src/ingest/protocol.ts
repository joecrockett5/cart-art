// Messages between `client.ts` (main thread) and `worker.ts` (the ingest Worker).

import type { IngestEvent, LibraryId } from '../services';
import type { Listing } from './source';

export type ToWorker =
  /** `remember`: store the directory handle for "Reopen" (false in a private window, DECISIONS D16). */
  | { type: 'open'; reqId: number; source: File[] | FileSystemDirectoryHandle | Listing; remember?: boolean }
  | { type: 'crcOf'; reqId: number; library: LibraryId; cartId: string };

export type FromWorker =
  | { type: 'event'; reqId: number; event: IngestEvent }
  | { type: 'result'; reqId: number; ok: true; value: unknown }
  | { type: 'result'; reqId: number; ok: false; error: string };
