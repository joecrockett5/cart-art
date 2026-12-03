// Streaming CRC32 of whole ROM files (docs/research/03-file-formats.md §6; docs/ARCHITECTURE.md §4.2).

import { CRC32_INIT, crc32Digest, crc32Update, crcHex } from '../format/crc32';

export const CRC_CHUNK = 1024 * 1024;

/** CRC32 of a whole file, read in `chunk`-byte `Blob.slice`s: never more than one chunk in memory. */
export async function crcOfFile(file: Blob, chunk = CRC_CHUNK): Promise<string> {
  let state = CRC32_INIT;
  for (let at = 0; at < file.size; at += chunk) {
    const buf = await file.slice(at, Math.min(at + chunk, file.size)).arrayBuffer();
    state = crc32Update(state, new Uint8Array(buf));
  }
  return crcHex(crc32Digest(state));
}

/** The `crcs` cache key: name (path), size and mtime (brief §5.1). */
export const crcCacheKey = (path: string, size: number, lastModified: number): string =>
  `${path}|${size}|${lastModified}`;

interface Job {
  id: string;
  file: Blob;
  waiters: { resolve: (crc: string) => void; reject: (e: unknown) => void }[];
}

/**
 * A one-at-a-time background queue. `prioritise` moves a job to the front (or joins the one in flight) and
 * resolves with its CRC. `onResult` is called once per job, in completion order; `cancel` stops after the current
 * chunk's job and rejects every waiter.
 */
export class CrcQueue {
  private queue: Job[] = [];
  private byId = new Map<string, Job>();
  private current: Job | undefined;
  private running: Promise<void> | undefined;
  private cancelled = false;

  constructor(
    private readonly onResult: (
      id: string,
      crc: string | Error,
      prioritised: boolean,
    ) => void | Promise<void>,
    private readonly chunk = CRC_CHUNK,
  ) {}

  add(id: string, file: Blob): void {
    if (this.byId.has(id)) return;
    const job: Job = { id, file, waiters: [] };
    this.byId.set(id, job);
    this.queue.push(job);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get pending(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  prioritise(id: string): Promise<string> | undefined {
    const job = this.byId.get(id);
    if (!job) return undefined;
    const p = new Promise<string>((resolve, reject) => job.waiters.push({ resolve, reject }));
    if (job !== this.current) {
      this.queue.splice(this.queue.indexOf(job), 1);
      this.queue.unshift(job);
    }
    this.start();
    return p;
  }

  /** Start (or keep) the background pass; resolves when the queue is empty or cancelled. */
  start(): Promise<void> {
    this.running ??= this.loop().finally(() => (this.running = undefined));
    return this.running;
  }

  cancel(): void {
    this.cancelled = true;
    for (const job of [...this.queue, ...(this.current ? [this.current] : [])]) {
      for (const w of job.waiters) w.reject(new Error('cancelled'));
      job.waiters = [];
    }
    this.queue = [];
    this.byId.clear();
  }

  private async loop(): Promise<void> {
    while (!this.cancelled && this.queue.length) {
      const job = this.queue.shift()!;
      this.current = job;
      let result: string | Error;
      try {
        result = await crcOfFile(job.file, this.chunk);
      } catch (e) {
        result = e instanceof Error ? e : new Error(String(e));
      }
      this.current = undefined;
      if (this.cancelled) return;
      this.byId.delete(job.id);
      await this.onResult(job.id, result, job.waiters.length > 0);
      for (const w of job.waiters) {
        if (typeof result === 'string') w.resolve(result);
        else w.reject(result);
      }
    }
  }
}
