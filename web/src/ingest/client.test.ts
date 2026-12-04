import { describe, expect, it } from 'vitest';
import type { IngestEvent } from '../services';
import type { CartArtDb } from '../store/schema';
import { entryOf, freshDb } from '../test/fs';
import { createIngest } from './client';
import type { FromWorker, ToWorker } from './protocol';

/** A stand-in Worker that answers like `worker.ts` would, from a script. */
function fakeWorker(script: (m: ToWorker, reply: (r: FromWorker) => void) => void) {
  const sent: ToWorker[] = [];
  const w = {
    onmessage: null as ((ev: MessageEvent<FromWorker>) => void) | null,
    onerror: null,
    postMessage(m: ToWorker) {
      sent.push(m);
      queueMicrotask(() => script(m, (r) => w.onmessage?.({ data: r } as MessageEvent<FromWorker>)));
    },
    terminate() {},
  };
  return { worker: w as unknown as Worker, sent };
}

describe('createIngest', () => {
  it('relays an open’s events (including after it resolves) and its result', async () => {
    const later: (() => void)[] = [];
    const { worker, sent } = fakeWorker((m, reply) => {
      if (m.type !== 'open') return;
      reply({ type: 'event', reqId: m.reqId, event: { type: 'layout', layout: 'plain' } });
      reply({ type: 'result', reqId: m.reqId, ok: true, value: 'Lib' });
      later.push(() => reply({ type: 'event', reqId: m.reqId, event: { type: 'done' } }));
    });
    const ingest = createIngest(() => worker, freshDb);
    const events: IngestEvent[] = [];
    const files = [new File(['x'], 'a.gba')];
    expect(await ingest.open(files, (e) => events.push(e))).toBe('Lib');
    later.forEach((f) => f());
    expect(events.map((e) => e.type)).toEqual(['layout', 'done']);
    expect(sent[0]).toMatchObject({ type: 'open', source: files });
  });

  it('crcOf resolves and rejects with the worker’s answer', async () => {
    const { worker } = fakeWorker((m, reply) => {
      if (m.type !== 'crcOf') return;
      if (m.cartId === 'GBA/A') reply({ type: 'result', reqId: m.reqId, ok: true, value: 'cbf43926' });
      else reply({ type: 'result', reqId: m.reqId, ok: false, error: 'No cart' });
    });
    const ingest = createIngest(() => worker, freshDb);
    expect(await ingest.crcOf('L', 'GBA/A')).toBe('cbf43926');
    await expect(ingest.crcOf('L', 'GBA/B')).rejects.toThrow('No cart');
  });

  it('reopen is false without a stored directory handle; no FSA picker under jsdom', async () => {
    const db = await freshDb();
    await db.put('libraries', { id: 'L', layout: 'plain', openedAt: 1, skipped: [] });
    let made = 0;
    const ingest = createIngest(
      () => {
        made++;
        return fakeWorker(() => {}).worker;
      },
      () => Promise.resolve(db),
    );
    expect(await ingest.reopen('L', () => {})).toBe(false);
    expect(await ingest.reopen('Missing', () => {})).toBe(false);
    expect(made).toBe(0); // the Worker is created lazily
    expect(ingest.canPickDirectory).toBe(false);
  });

  it('reopen asks for read permission and opens the stored handle', async () => {
    const asked: string[] = [];
    const handle = {
      kind: 'directory',
      name: 'L',
      queryPermission: async () => (asked.push('query'), 'prompt'),
      requestPermission: async () => (asked.push('request'), 'granted'),
    };
    // A real FileSystemDirectoryHandle is structured-cloneable; this stand-in (with functions) is not, so the
    // database is stubbed to the one read `reopen` makes: the handles store (never the library record).
    const db = {
      get: async (store: string, id: string) => (store === 'handles' && id === 'L' ? handle : undefined),
    } as unknown as CartArtDb;
    const { worker, sent } = fakeWorker((m, reply) => {
      if (m.type === 'open') reply({ type: 'result', reqId: m.reqId, ok: true, value: 'L' });
    });
    const ingest = createIngest(
      () => worker,
      () => Promise.resolve(db),
    );
    expect(await ingest.reopen('L', () => {})).toBe(true);
    expect(asked).toEqual(['query', 'request']);
    expect(sent[0]).toMatchObject({ type: 'open', remember: true });
  });

  it('a directory opened in a window that looks private is not remembered (DECISIONS D16)', async () => {
    const handle = { kind: 'directory', name: 'L' } as unknown as FileSystemDirectoryHandle;
    const { worker, sent } = fakeWorker((m, reply) => {
      if (m.type === 'open') reply({ type: 'result', reqId: m.reqId, ok: true, value: 'L' });
    });
    let priv = true;
    const ingest = createIngest(
      () => worker,
      freshDb,
      async () => priv,
    );
    await ingest.open(handle, () => {});
    priv = false;
    await ingest.open(handle, () => {});
    await ingest.open([new File(['x'], 'a.gba')], () => {});
    expect(sent.map((m) => (m.type === 'open' ? m.remember : null))).toEqual([false, true, false]);
  });

  it('a dropped folder is listed here and sent as a listing, never remembered (DECISIONS D17)', async () => {
    const { worker, sent } = fakeWorker((m, reply) => {
      if (m.type === 'open') reply({ type: 'result', reqId: m.reqId, ok: true, value: 'SD' });
    });
    const ingest = createIngest(
      () => worker,
      freshDb,
      async () => false,
    );
    const events: IngestEvent[] = [];
    const card = entryOf('SD', { 'Roms/GB/T.gb': 't', 'Music/song.mp3': 'm' }, new Set(['.Trashes']));
    expect(await ingest.openDropped([card], (e) => events.push(e))).toBe('SD');
    expect(events[0]).toMatchObject({ type: 'progress', phase: 'list' });
    const m = sent[0];
    if (m?.type !== 'open' || Array.isArray(m.source) || !('kind' in m.source) || m.source.kind !== 'listing')
      throw new Error('expected a listing');
    expect(m.remember).toBeUndefined();
    expect(m.source.root).toBe('SD');
    expect(m.source.files.map((f) => f.path)).toEqual(['SD/Roms/GB/T.gb']);
  });
});
