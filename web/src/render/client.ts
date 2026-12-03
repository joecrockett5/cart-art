// The renderer as the app sees it (`RenderApi`): a pool of render Workers (worker.ts), one request per Worker at a
// time, so the order requests start in follows their priority:
//   1. `png` and `bakeLabel` (the user is waiting on them), oldest first;
//   2. the small one-off calls (`labelFromArt`, `probeLabel`, `headerFacts`, `decodePreview`), oldest first;
//   3. `thumbnail`, newest first (the cards just scrolled into view).
// Results come back as transferred buffers; request bytes are copied, so the caller's arrays stay usable.

import type { RenderApi, RenderEngine } from './api';
import type { Op, Req, Res } from './protocol';

/** The part of `Worker` the client uses (a fake in tests). */
export interface WorkerLike {
  postMessage(message: Req): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<Res>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface RenderClientOptions {
  /** Workers in the pool; default `min(4, hardwareConcurrency − 1)`, at least 1. */
  size?: number;
  spawn?: () => WorkerLike;
}

interface Job {
  op: Op;
  args: unknown[];
  resolve: (v: never) => void;
  reject: (e: Error) => void;
}

interface Slot {
  worker: WorkerLike;
  job?: Job & { id: number };
}

const URGENT: ReadonlySet<Op> = new Set<Op>(['png', 'bakeLabel']);

function defaultSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  return Math.max(1, Math.min(4, (cores || 2) - 1));
}

function spawnWorker(): WorkerLike {
  return new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
    name: 'render',
  }) as unknown as WorkerLike;
}

export function createRenderClient(options: RenderClientOptions = {}): RenderApi {
  const size = Math.max(1, Math.floor(options.size ?? defaultSize()));
  const spawn = options.spawn ?? spawnWorker;
  const slots: Slot[] = [];
  const urgent: Job[] = [];
  const normal: Job[] = [];
  const thumbnails: Job[] = [];
  let nextId = 1;
  let disposed = false;

  const next = (): Job | undefined => urgent.shift() ?? normal.shift() ?? thumbnails.pop();

  function finish(slot: Slot): void {
    slot.job = undefined;
    pump();
  }

  function start(slot: Slot, job: Job): void {
    const id = nextId++;
    slot.job = { ...job, id };
    slot.worker.postMessage({ id, op: job.op, args: job.args } as Req);
  }

  function addSlot(): Slot {
    const slot: Slot = { worker: spawn() };
    slot.worker.onmessage = (e) => {
      const res = e.data;
      const job = slot.job;
      if (!job || job.id !== res.id) return;
      if (res.ok) job.resolve(res.result as never);
      else job.reject(new Error(res.error));
      finish(slot);
    };
    slot.worker.onerror = (e) => {
      // The Worker itself failed (not a renderer error, which comes back as a message): drop it; the next job
      // starts a new one.
      e.preventDefault?.();
      slot.worker.terminate();
      slots.splice(slots.indexOf(slot), 1);
      slot.job?.reject(new Error(`render worker failed: ${e.message || 'unknown error'}`));
      slot.job = undefined;
      pump();
    };
    slots.push(slot);
    return slot;
  }

  function pump(): void {
    if (disposed) return;
    for (;;) {
      const queued = urgent.length + normal.length + thumbnails.length;
      if (queued === 0) return;
      const slot = slots.find((s) => !s.job) ?? (slots.length < size ? addSlot() : undefined);
      if (!slot) return;
      start(slot, next()!);
    }
  }

  function call<K extends Op>(
    op: K,
    ...args: Parameters<RenderEngine[K]>
  ): Promise<ReturnType<RenderEngine[K]>> {
    if (disposed) return Promise.reject(new Error('the render client is disposed'));
    return new Promise((resolve, reject) => {
      const job: Job = { op, args, resolve: resolve as (v: never) => void, reject };
      (URGENT.has(op) ? urgent : op === 'thumbnail' ? thumbnails : normal).push(job);
      pump();
    });
  }

  return {
    thumbnail: (spec) => call('thumbnail', spec),
    png: (spec, settings) => call('png', spec, settings),
    bakeLabel: (source, system, crop) => call('bakeLabel', source, system, crop),
    labelFromArt: (image, system, art) => call('labelFromArt', image, system, art),
    probeLabel: (png) => call('probeLabel', png),
    headerFacts: (system, header) => call('headerFacts', system, header),
    decodePreview: (source, maxSide) => call('decodePreview', source, maxSide),
    dispose() {
      if (disposed) return;
      disposed = true;
      const gone = new Error('the render client is disposed');
      for (const slot of slots) {
        slot.worker.terminate();
        slot.job?.reject(gone);
      }
      for (const job of [...urgent, ...normal, ...thumbnails]) job.reject(gone);
      slots.length = urgent.length = normal.length = thumbnails.length = 0;
    },
  };
}
