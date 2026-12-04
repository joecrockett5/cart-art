// The ingest pipeline (docs/ARCHITECTURE.md §4): scan → headers → SD import → IndexedDB → `ready` → background
// CRCs. Plain code with no Worker APIs, so tests drive it directly; `worker.ts` wraps it.

import { decodeShellFile } from '../format/cartShell';
import { HEADER_BYTES, headerDisplay } from '../format/header';
import { isWellFormedPng } from '../format/png';
import { cartKey, compareCodePoints, importedLabelLookup, labelLookup } from '../format/stem';
import type { IngestEvent } from '../services';
import { putBlobBytes } from '../store/blobs';
import type { CartArtDb, CartRecord, ImportedLabelRecord, LibraryId, LibraryRecord } from '../store/schema';
import { libraryRange } from '../store/store';
import type { RomInfo, SkippedFile } from '../types';
import { CRC_CHUNK, CrcQueue, crcCacheKey, crcOfFile } from './crc';
import { scan } from './scan';
import type { RomCandidate, ScanResult } from './scan';
import type { SourceDir } from './source';

/** The error's text, keeping a DOMException's name (e.g. QuotaExceededError) so the UI can say what it means. */
export function errorMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  return e.name && e.name !== 'Error' && !e.message.includes(e.name) ? `${e.name}: ${e.message}` : e.message;
}

export interface IngestOptions {
  /** Bytes per CRC read (default 1 MiB). */
  crcChunk?: number;
  /**
   * Flush CRC results to the DB and emit a `crc` event at least this often (ms, default 500)… Each event costs the
   * page a pass over every cart (the UI re-sorts), so on a big library they come a few times a second, not every
   * 64 CRCs (docs/ARCHITECTURE.md §11).
   */
  crcFlushMs?: number;
  /** …or once this many results are waiting (default 256). */
  crcFlushCount?: number;
  /** Header reads in flight (default 32). */
  headerConcurrency?: number;
}

interface Session {
  library: LibraryId;
  emit: (e: IngestEvent) => void;
  /** Files of this session's carts, for CRCs. Held as `File` references only: no bytes are kept. */
  carts: Map<string, { path: string; size: number; lastModified: number; file: File }>;
  crcs: Map<string, string>;
  queue: CrcQueue;
  pending: { id: string; crc: string }[];
  timer: ReturnType<typeof setTimeout> | undefined;
  flushing: Promise<void>;
  total: number;
  done: number;
  pass: Promise<void>;
}

/** Run `fn` over `items` with at most `limit` in flight; results keep the input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (t: T, i: number) => Promise<R>,
) {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const PROGRESS_EVERY = 100;

/** What the last `open` found that `IngestEvent` has no place for yet (contract change requested). */
export interface IngestReport {
  /**
   * `Labels/<SYS>/*.png` files that pair with no cart, as the device would see them (lower-cased, not
   * normalised: an NFD label beside an NFC ROM name does not pair, 03-file-formats §5). Sorted paths.
   */
  unpairedLabels: string[];
}

export class IngestEngine {
  private session: Session | undefined;
  /** Set by each `open` before `ready`. */
  report: IngestReport = { unpairedLabels: [] };
  private readonly opts: Required<IngestOptions>;

  constructor(
    private readonly db: () => Promise<CartArtDb>,
    opts: IngestOptions = {},
  ) {
    this.opts = {
      crcChunk: opts.crcChunk ?? CRC_CHUNK,
      crcFlushMs: opts.crcFlushMs ?? 500,
      crcFlushCount: opts.crcFlushCount ?? 256,
      headerConcurrency: opts.headerConcurrency ?? 32,
    };
  }

  /**
   * Open a folder: everything up to `ready` is awaited; CRCs then continue in the background (see `whenIdle`).
   * `handle` (a `FileSystemDirectoryHandle`) is stored in `handles` for "reopen"; the caller leaves it out in a
   * private window (DECISIONS D16).
   */
  async open(root: SourceDir, emit: (e: IngestEvent) => void, handle?: unknown): Promise<LibraryId> {
    await this.stop();
    try {
      const found = await scan(root);
      emit({ type: 'layout', layout: found.layout });
      emit({ type: 'progress', phase: 'list', done: found.roms.length, total: found.roms.length });
      return await this.ingest(found, emit, handle);
    } catch (e) {
      emit({ type: 'error', message: errorMessage(e) });
      throw e;
    }
  }

  /** Resolves when the current background CRC pass has finished (or been replaced). */
  whenIdle(): Promise<void> {
    return this.session?.pass ?? Promise.resolve();
  }

  /** The CRC of one cart now: from this session, the DB cache, or computed ahead of the queue. */
  async crcOf(library: LibraryId, cartId: string): Promise<string> {
    const s = this.session?.library === library ? this.session : undefined;
    const known = s?.crcs.get(cartId);
    if (known) return known;
    const queued = s?.queue.prioritise(cartId);
    if (queued) return queued;
    const again = s?.crcs.get(cartId);
    if (again) return again;
    const stored = await (await this.db()).get('carts', [library, cartId]);
    if (stored?.crc) return stored.crc;
    const entry = s?.carts.get(cartId);
    if (entry) {
      const crc = await crcOfFile(entry.file, this.opts.crcChunk);
      s!.crcs.set(cartId, crc);
      s!.pending.push({ id: cartId, crc });
      await this.flush(s!);
      return crc;
    }
    if (!stored) throw new Error(`No cart ${cartId} in ${library}.`);
    throw new Error('The folder is not open: open it again to compute its CRCs.');
  }

  /** Stop the background pass of the current session, keeping the CRCs computed so far. */
  async stop(): Promise<void> {
    const s = this.session;
    if (!s) return;
    this.session = undefined;
    s.queue.cancel();
    if (s.timer) clearTimeout(s.timer);
    s.timer = undefined;
    await this.flush(s);
  }

  // ---------------------------------------------------------------- pipeline

  private async ingest(
    found: ScanResult,
    emit: (e: IngestEvent) => void,
    handle?: unknown,
  ): Promise<LibraryId> {
    const db = await this.db();
    const library = found.root;
    const skipped: SkippedFile[] = [...found.skipped];

    // Headers: the first min(size, 0x150) bytes of each ROM.
    const total = found.roms.length;
    let done = 0;
    const read = await mapLimit(found.roms, this.opts.headerConcurrency, async (rom) => {
      try {
        return await readRom(rom);
      } catch {
        skipped.push({ path: rom.path, reason: 'unreadable' });
        return undefined;
      } finally {
        done++;
        if (done % PROGRESS_EVERY === 0 || done === total) {
          emit({ type: 'progress', phase: 'headers', done, total });
        }
      }
    });
    const roms = read.filter((r): r is NonNullable<typeof r> => r !== undefined);

    // SD import: Labels/<SYS>/*.png into blobs, and the two shell files as raw text.
    const imported = new Map<string, ImportedLabelRecord>();
    let importDone = 0;
    const importTotal = found.labels.length;
    const blobs = await mapLimit(found.labels, 4, async (label) => {
      try {
        const bytes = new Uint8Array(await (await label.source.file()).arrayBuffer());
        // A file slot-mini can't decode shows the text label on the device: don't call it an imported label.
        if (!isWellFormedPng(bytes)) {
          skipped.push({ path: label.path, reason: 'not-a-png' });
          return undefined;
        }
        return await putBlobBytes(db, bytes, 'image/png');
      } catch (e) {
        // A full disk isn't this label's fault: stop, so the user hears "storage is full", not "couldn't be read".
        if ((e as { name?: unknown } | null)?.name === 'QuotaExceededError') throw e;
        skipped.push({ path: label.path, reason: 'unreadable' });
        return undefined;
      } finally {
        importDone++;
        if (importDone % PROGRESS_EVERY === 0 || importDone === importTotal) {
          emit({ type: 'progress', phase: 'import', done: importDone, total: importTotal });
        }
      }
    });
    found.labels.forEach((label, i) => {
      const blob = blobs[i];
      const lookup = importedLabelLookup(label.system, label.name);
      // Names that differ only by case (case-sensitive file systems): the first in path order wins.
      if (blob && !imported.has(lookup)) imported.set(lookup, { library, lookup, name: label.name, blob });
    });
    const paired = new Set(roms.map((r) => labelLookup(r.info.system, r.info.stem)));
    this.report = {
      unpairedLabels: found.labels
        .filter((l, i) => blobs[i] && !paired.has(importedLabelLookup(l.system, l.name)))
        .map((l) => l.path),
    };

    const record: LibraryRecord = { id: library, layout: found.layout, openedAt: Date.now(), skipped: [] };
    if (this.report.unpairedLabels.length) record.unpairedLabels = this.report.unpairedLabels;
    if (found.userShells) {
      const text = await readText(found.userShells.file());
      if (text === null) record.userShellsUnreadable = true;
      else record.userShells = text;
    }
    if (found.systemShells) {
      // An unreadable system file is read as empty, as slot-mini's scan does (03-file-formats §4.2).
      const text = await readText(found.systemShells.file());
      if (text !== null) record.systemShells = text;
    }
    record.skipped = skipped.sort((a, b) => compareCodePoints(a.path, b.path));

    // One transaction: the library, its handle, its carts (CRCs from the cache) and its imported labels.
    const tx = db.transaction(['libraries', 'handles', 'carts', 'importedLabels', 'crcs'], 'readwrite');
    const libraries = tx.objectStore('libraries');
    const carts = tx.objectStore('carts');
    const labels = tx.objectStore('importedLabels');
    const crcs = tx.objectStore('crcs');
    const [prev, cached] = await Promise.all([
      libraries.get(library),
      Promise.all(roms.map((r) => crcs.get(crcCacheKey(r.info.path, r.info.size, r.info.lastModified)))),
    ]);
    // A new handle replaces the stored one; an open without one (folder upload) keeps it. The old handle is never
    // read here (see LibraryRecord.hasHandle).
    if (handle !== undefined || prev?.hasHandle) record.hasHandle = true;
    const writes: Promise<unknown>[] = [
      libraries.put(record),
      ...(handle !== undefined ? [tx.objectStore('handles').put(handle, library)] : []),
      carts.delete(libraryRange(library)),
      labels.delete(libraryRange(library)),
    ];
    roms.forEach((r, i) => {
      const crc = cached[i]?.crc;
      const rec: CartRecord = { ...r.info, library };
      if (crc) rec.crc = crc;
      writes.push(carts.put(rec));
    });
    for (const l of imported.values()) writes.push(labels.put(l));
    await Promise.all(writes);
    await tx.done;

    emit({
      type: 'ready',
      library,
      carts: roms.length,
      skipped: record.skipped,
      ...(found.romsFolder ? { romsFolder: true } : {}),
    });

    // Background CRCs for every cart the cache did not know.
    const session = this.newSession(library, emit);
    roms.forEach((r, i) => {
      const { info, file } = r;
      session.carts.set(info.id, { path: info.path, size: info.size, lastModified: info.lastModified, file });
      const crc = cached[i]?.crc;
      if (crc) session.crcs.set(info.id, crc);
      else session.queue.add(info.id, file);
    });
    session.total = session.queue.pending;
    session.pass = this.runPass(session);
    return library;
  }

  private newSession(library: LibraryId, emit: (e: IngestEvent) => void): Session {
    const s: Session = {
      library,
      emit,
      carts: new Map(),
      crcs: new Map(),
      queue: new CrcQueue(async (id, result, prioritised) => {
        s.done++;
        if (typeof result !== 'string') return; // unreadable now: the cart simply has no CRC
        s.crcs.set(id, result);
        s.pending.push({ id, crc: result });
        if (prioritised || s.pending.length >= this.opts.crcFlushCount) await this.flush(s);
        else s.timer ??= setTimeout(() => void this.flush(s), this.opts.crcFlushMs);
      }, this.opts.crcChunk),
      pending: [],
      timer: undefined,
      flushing: Promise.resolve(),
      total: 0,
      done: 0,
      pass: Promise.resolve(),
    };
    this.session = s;
    return s;
  }

  private async runPass(s: Session): Promise<void> {
    try {
      await s.queue.start();
      if (this.session !== s) return; // replaced by a newer open
      await this.flush(s);
      s.emit({ type: 'done' });
    } catch (e) {
      s.emit({ type: 'error', message: errorMessage(e) });
    }
  }

  /** Write waiting CRCs to `crcs` and onto their cart records, then tell the UI. Serialised per session. */
  private flush(s: Session): Promise<void> {
    if (s.timer) clearTimeout(s.timer);
    s.timer = undefined;
    const batch = s.pending.splice(0);
    s.flushing = s.flushing.then(async () => {
      if (!batch.length) return;
      const db = await this.db();
      const tx = db.transaction(['crcs', 'carts'], 'readwrite');
      const crcs = tx.objectStore('crcs');
      const carts = tx.objectStore('carts');
      await Promise.all(
        batch.map(async ({ id, crc }) => {
          const meta = s.carts.get(id)!;
          await crcs.put({ id: crcCacheKey(meta.path, meta.size, meta.lastModified), crc });
          const cart = await carts.get([s.library, id]);
          // Only if the record is still this file (a newer open may have replaced it).
          if (
            cart &&
            cart.path === meta.path &&
            cart.size === meta.size &&
            cart.lastModified === meta.lastModified
          ) {
            await carts.put({ ...cart, crc });
          }
        }),
      );
      await tx.done;
      if (this.session === s || this.session === undefined) {
        s.emit({ type: 'crc', items: batch });
        s.emit({ type: 'progress', phase: 'crc', done: s.done, total: s.total });
      }
    });
    return s.flushing;
  }
}

async function readRom(rom: RomCandidate): Promise<{ info: RomInfo; file: File }> {
  const file = await rom.source.file();
  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const info: RomInfo = {
    id: rom.id,
    system: rom.system,
    stem: rom.stem,
    key: cartKey(rom.stem),
    path: rom.path,
    size: file.size,
    lastModified: file.lastModified,
    header,
    ...headerDisplay(rom.system, header, file.size),
  };
  return { info, file };
}

async function readText(file: Promise<File>): Promise<string | null> {
  try {
    return decodeShellFile(new Uint8Array(await (await file).arrayBuffer()));
  } catch {
    return null;
  }
}
