// `IngestApi` for the UI: posts the picked files or directory handle to the ingest Worker and relays its events.
// The main thread only forwards references; every byte is read in the Worker.

import type { IngestApi, IngestEvent, LibraryId } from '../services';
import { openCartArtDb } from '../store/schema';
import type { CartArtDb } from '../store/schema';
import { looksPrivate } from './privacy';
import type { FromWorker, ToWorker } from './protocol';
import { listForScan } from './scan';
import { dirFromEntries, dirFromEntry } from './source';

/** The parts of the File System Access permission API we use (not in TypeScript's DOM lib here). */
interface PermissionHandle {
  queryPermission?(d: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' }): Promise<PermissionState>;
}

export function canPickDirectory(): boolean {
  return typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

function isDirectoryHandle(h: unknown): h is FileSystemDirectoryHandle {
  return typeof h === 'object' && h !== null && (h as { kind?: unknown }).kind === 'directory';
}

/** Ask for read access to a stored handle; true when granted. Must run on the main thread (user activation). */
export async function ensureReadPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as unknown as PermissionHandle;
  try {
    if ((await h.queryPermission?.({ mode: 'read' })) === 'granted') return true;
    return (await h.requestPermission?.({ mode: 'read' })) === 'granted';
  } catch {
    return false;
  }
}

/** A `ToWorker` message before its `reqId` is assigned. */
type Request = ToWorker extends infer M ? (M extends unknown ? Omit<M, 'reqId'> : never) : never;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onEvent?: (e: IngestEvent) => void;
}

export function createIngest(
  makeWorker: () => Worker = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  db: () => Promise<CartArtDb> = openCartArtDb,
  isPrivate: () => Promise<boolean> = looksPrivate,
): IngestApi {
  let worker: Worker | undefined;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const listeners = new Map<number, (e: IngestEvent) => void>();

  const getWorker = () => {
    if (worker) return worker;
    const w = makeWorker();
    w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'event') {
        listeners.get(m.reqId)?.(m.event);
        // An open's events continue after its promise resolves (background CRCs), until done/error.
        if (m.event.type === 'done' || m.event.type === 'error') listeners.delete(m.reqId);
        return;
      }
      const p = pending.get(m.reqId);
      if (!p) return;
      pending.delete(m.reqId);
      if (m.ok) p.resolve(m.value);
      else {
        listeners.delete(m.reqId);
        p.reject(new Error(m.error));
      }
    };
    w.onerror = (ev) => {
      const err = new Error(ev.message || 'The ingest worker failed.');
      for (const p of pending.values()) p.reject(err);
      for (const l of listeners.values()) l({ type: 'error', message: err.message });
      pending.clear();
      listeners.clear();
      worker?.terminate();
      worker = undefined;
    };
    worker = w;
    return w;
  };

  const call = <T>(msg: Request, onEvent?: (e: IngestEvent) => void) => {
    const reqId = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject });
      if (onEvent) {
        // A newer open replaces the older one in the Worker: stop relaying the older one's events.
        if (msg.type === 'open') listeners.clear();
        listeners.set(reqId, onEvent);
      }
      getWorker().postMessage({ ...msg, reqId } as ToWorker);
    });
  };

  // A handle is remembered for "Reopen" unless the window looks private (DECISIONS D16).
  const open = async (source: File[] | FileSystemDirectoryHandle, onEvent: (e: IngestEvent) => void) => {
    const remember = !Array.isArray(source) && !(await isPrivate());
    return call<LibraryId>({ type: 'open', source, remember }, onEvent);
  };

  return {
    open,

    async reopen(library, onEvent) {
      // The only read of a stored handle (LibraryRecord.hasHandle says why).
      const handle = await (await db()).get('handles', library);
      if (!isDirectoryHandle(handle)) return false;
      if (!(await ensureReadPermission(handle))) return false;
      await open(handle, onEvent);
      return true;
    },

    async openDropped(entries, onEvent) {
      // Entries can't be sent to a Worker: list what the scan needs here (folder listings only, no file reads).
      const only = entries.length === 1 ? entries[0] : undefined;
      const root = only?.isDirectory
        ? dirFromEntry(only as FileSystemDirectoryEntry)
        : dirFromEntries(entries);
      onEvent({ type: 'progress', phase: 'list', done: 0, total: 0 });
      const listing = await listForScan(root);
      return call<LibraryId>({ type: 'open', source: listing }, onEvent);
    },

    crcOf(library, cartId) {
      return call<string>({ type: 'crcOf', library, cartId });
    },

    get canPickDirectory() {
      return canPickDirectory();
    },
  };
}
