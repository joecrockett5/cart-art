// @vitest-environment node
/// <reference types="node" />
// The render client's pool and queue, with fake Workers that run the real WASM engine (needs `npm run wasm`).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSync } from './pkg/cart_render_wasm.js';
import { createEngine } from './engine';
import { createRenderClient, type WorkerLike } from './client';
import type { CartSpec, RenderEngine } from './api';
import { isWasmInit, type Req, type Res, type WasmInit } from './protocol';
import { sharedModule } from './wasm';
import { DEFAULT_CROP, DEFAULT_SETTINGS } from '../types';
import { makeGbRom } from '../test/roms';

let engine: RenderEngine;
let compiled: WebAssembly.Module;
beforeAll(() => {
  compiled = new WebAssembly.Module(
    readFileSync(fileURLToPath(new URL('./pkg/cart_render_wasm_bg.wasm', import.meta.url))),
  );
  initSync({ module: compiled });
  engine = createEngine();
});

/**
 * Fake Workers that answer from the engine on a later task, recording what they ran. Sent no module, a Worker
 * "compiles" one (answers with the real module, or with none if `compiles` is false).
 */
function pool(compiles = true) {
  const ran: string[] = [];
  const workers: FakeWorker[] = [];
  class FakeWorker implements WorkerLike {
    onmessage: ((e: MessageEvent<Res | WasmInit>) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    terminated = false;
    busy = 0;
    /** The `WasmInit` the client sent: `module`, `none`, or not yet. */
    init?: 'module' | 'none';
    postMessage(req: Req | WasmInit): void {
      if (isWasmInit(req)) {
        this.init = req.module ? 'module' : 'none';
        if (!req.module) {
          setTimeout(() => {
            const answer: WasmInit = compiles ? { type: 'wasm', module: compiled } : { type: 'wasm' };
            this.onmessage?.({ data: answer } as MessageEvent<WasmInit>);
          }, 1);
        }
        return;
      }
      ran.push(`${req.op}:${req.op === 'thumbnail' ? (req.args[0] as CartSpec).stem : ''}`);
      this.busy++;
      setTimeout(() => {
        this.busy--;
        if (this.terminated) return;
        let res: Res;
        try {
          const run = engine[req.op] as (...a: unknown[]) => unknown;
          res = { id: req.id, ok: true, result: run(...req.args) };
        } catch (err) {
          res = { id: req.id, ok: false, error: (err as Error).message };
        }
        this.onmessage?.({ data: res } as MessageEvent<Res>);
      }, 1);
    }
    terminate(): void {
      this.terminated = true;
    }
  }
  const spawn = () => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  };
  return { ran, workers, spawn };
}

const header = makeGbRom({ title: 'SYNTH', cgbFlag: 0x80 }).subarray(0, 0x150);
const spec = (stem: string): CartSpec => ({ system: 'GBC', stem, header, label: 'text' });

describe('the render client', () => {
  it('runs png and bakes first, then one-off calls, then the newest thumbnails', async () => {
    const p = pool();
    const client = createRenderClient({ size: 1, spawn: p.spawn });
    const done = [
      client.thumbnail(spec('t1')),
      client.thumbnail(spec('t2')),
      client.thumbnail(spec('t3')),
      client.headerFacts('GBC', header),
      client.png(spec('p'), DEFAULT_SETTINGS),
      client.bakeLabel(new Uint8Array(3), 'GB', DEFAULT_CROP).catch((e: Error) => e),
    ];
    const results = await Promise.all(done);
    expect(p.ran).toEqual([
      'thumbnail:t1',
      'png:',
      'bakeLabel:',
      'headerFacts:',
      'thumbnail:t3',
      'thumbnail:t2',
    ]);
    expect(p.workers).toHaveLength(1);
    expect(results[0]).toMatchObject({ width: 312, height: 337 });
    expect(results[3]).toMatchObject({ autoShape: 'notched' });
    expect((results[4] as Uint8Array).subarray(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
    expect(results[5]).toBeInstanceOf(Error);
    expect((results[5] as Error).message).toMatch(/not a PNG, JPEG or WebP/);
    client.dispose();
  });

  it('grows the pool to its size and no further, one job per Worker', async () => {
    const p = pool();
    const client = createRenderClient({ size: 3, spawn: p.spawn });
    const jobs = Array.from({ length: 8 }, (_, i) => client.thumbnail(spec(`t${i}`)));
    expect(p.workers).toHaveLength(3);
    expect(p.workers.every((w) => w.busy === 1)).toBe(true);
    await Promise.all(jobs);
    expect(p.ran).toHaveLength(8);
    expect(p.workers).toHaveLength(3);
    client.dispose();
  });

  it('has the first Worker compile the renderer and sends its module to the others', async () => {
    const p = pool();
    const client = createRenderClient({ size: 3, spawn: p.spawn });
    client.warm();
    expect(p.workers).toHaveLength(3);
    expect(p.workers.map((w) => w.init)).toEqual(['none', undefined, undefined]);
    await expect(client.thumbnail(spec('t'))).resolves.toMatchObject({ width: 312 });
    expect(p.workers.map((w) => w.init)).toEqual(['none', 'module', 'module']);
    await expect(sharedModule()).resolves.toBe(compiled);
    client.warm();
    expect(p.workers).toHaveLength(3);
    client.dispose();
  });

  it('lets every Worker load its own renderer when the first could not compile it', async () => {
    const p = pool(false);
    const client = createRenderClient({ size: 2, spawn: p.spawn });
    client.warm();
    await expect(client.headerFacts('GB', header)).resolves.toMatchObject({ autoShape: 'notched' });
    await new Promise((r) => setTimeout(r, 5));
    expect(p.workers.map((w) => w.init)).toEqual(['none', 'none']);
    client.dispose();
  });

  it('shares no module when the compiling Worker dies, and the rest load their own', async () => {
    const p = pool();
    const client = createRenderClient({ size: 2, spawn: p.spawn });
    client.warm();
    p.workers[0]!.terminate();
    p.workers[0]!.onerror?.({ message: 'out of memory', preventDefault() {} } as ErrorEvent);
    await new Promise((r) => setTimeout(r, 5));
    expect(p.workers[1]!.init).toBe('none');
    client.dispose();
  });

  it('replaces a Worker that fails and rejects its job', async () => {
    const p = pool();
    const client = createRenderClient({ size: 1, spawn: p.spawn });
    const first = client.thumbnail(spec('a'));
    p.workers[0]!.terminate();
    p.workers[0]!.onerror?.({ message: 'boom', preventDefault() {} } as ErrorEvent);
    await expect(first).rejects.toThrow(/render worker failed: boom/);
    await expect(client.headerFacts('GB', header)).resolves.toMatchObject({ autoShape: 'notched' });
    expect(p.workers).toHaveLength(2);
    client.dispose();
  });

  it('rejects everything once disposed', async () => {
    const p = pool();
    const client = createRenderClient({ size: 1, spawn: p.spawn });
    const running = client.thumbnail(spec('a'));
    const queued = client.thumbnail(spec('b'));
    client.dispose();
    await expect(running).rejects.toThrow(/disposed/);
    await expect(queued).rejects.toThrow(/disposed/);
    await expect(client.probeLabel(new Uint8Array())).rejects.toThrow(/disposed/);
    expect(p.workers[0]!.terminated).toBe(true);
  });
});
