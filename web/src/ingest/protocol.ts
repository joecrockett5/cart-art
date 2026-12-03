// Messages between `client.ts` (main thread) and `worker.ts` (the ingest Worker).

import type { IngestEvent, LibraryId } from '../services';

export type ToWorker =
  | { type: 'open'; reqId: number; source: File[] | FileSystemDirectoryHandle }
  | { type: 'crcOf'; reqId: number; library: LibraryId; cartId: string };

export type FromWorker =
  | { type: 'event'; reqId: number; event: IngestEvent }
  | { type: 'result'; reqId: number; ok: true; value: unknown }
  | { type: 'result'; reqId: number; ok: false; error: string };
