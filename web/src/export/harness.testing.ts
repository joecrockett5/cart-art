// In-process stand-ins for the export Worker, the save sink, the store and the render engine.

import type { CartSpec } from '../render/api';
import type { LibrarySnapshot } from '../services';
import type { LibraryRecord } from '../store/schema';
import type { CartView, Settings } from '../types';
import type { FromWorker, ToWorker, WorkerLike, WorkerScopeLike } from './protocol';
import { concat } from './readZip.testing';
import { serve, type PngEngine } from './run';
import type { SaveSink } from './save';

/** A Worker whose other end runs `serve` on this thread, message by message (asynchronously, like a real one). */
export class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;
  readonly scope: WorkerScopeLike;

  constructor(engine: () => Promise<PngEngine>) {
    this.scope = {
      onmessage: null,
      postMessage: (m: FromWorker) => {
        setTimeout(() => {
          if (!this.terminated) this.onmessage?.({ data: m } as MessageEvent<FromWorker>);
        });
      },
    };
    serve(this.scope, engine);
  }

  postMessage(m: ToWorker): void {
    setTimeout(() => {
      if (!this.terminated) this.scope.onmessage?.({ data: m } as MessageEvent<ToWorker>);
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** Describes a spec in its PNG bytes, so tests can check what was rendered without decoding anything. */
export function describeSpec(spec: CartSpec): string {
  const label =
    typeof spec.label === 'string'
      ? spec.label
      : `bytes:${new TextDecoder().decode(spec.label as Uint8Array)}`;
  return `png ${spec.system}/${spec.stem} label=${label} shell=${spec.shell ? JSON.stringify(spec.shell) : '-'}`;
}

export function fakeEngine(
  fail: (spec: CartSpec) => boolean = () => false,
): PngEngine & { calls: CartSpec[] } {
  const calls: CartSpec[] = [];
  return {
    calls,
    png(spec: CartSpec, _settings: Settings) {
      calls.push(spec);
      if (fail(spec)) throw new Error('the renderer gave up');
      return new TextEncoder().encode(describeSpec(spec));
    },
  };
}

export interface RecordingSink extends SaveSink {
  name: string;
  type: string;
  chunks: Uint8Array[];
  state: 'open' | 'closed' | 'aborted';
  bytes(): Uint8Array;
}

export function recordingSave() {
  const opened: RecordingSink[] = [];
  const save = async (name: string, type: string): Promise<SaveSink> => {
    const sink: RecordingSink = {
      name,
      type,
      chunks: [],
      state: 'open',
      async write(c) {
        if (sink.state !== 'open') throw new Error('write after close');
        sink.chunks.push(c.slice());
      },
      async close() {
        sink.state = 'closed';
      },
      async abort() {
        sink.state = 'aborted';
      },
      bytes: () => concat(sink.chunks),
    };
    opened.push(sink);
    return sink;
  };
  return { save, opened };
}

export function fakeStore(
  views: CartView[],
  blobs: Record<string, Uint8Array>,
  library: Partial<LibraryRecord> = {},
) {
  const snapshot: LibrarySnapshot = {
    library: { id: 'SD', layout: 'onion', openedAt: 0, skipped: [], ...library },
    views,
  };
  return {
    async load() {
      return snapshot;
    },
    async getBlob(ref: string) {
      const b = blobs[ref];
      if (!b) throw new Error(`no blob ${ref}`);
      return b;
    },
  };
}
