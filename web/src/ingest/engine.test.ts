import { describe, expect, it } from 'vitest';
import { crc32, crcHex } from '../format/crc32';
import type { IngestEvent } from '../services';
import { createStore } from '../store/store';
import { NOT_UTF8, failing, freshDb, tree } from '../test/fs';
import type { Entry } from '../test/fs';
import { makeGbaRom, makeGbRom } from '../test/roms';
import type { CartArtDb } from '../store/schema';
import { CRC_CHUNK, CrcQueue, crcOfFile } from './crc';
import { IngestEngine, mapLimit } from './engine';
import { testPng } from '../test/png';

const hex = (b: Uint8Array) => crcHex(crc32(b));

function recorder() {
  const events: IngestEvent[] = [];
  return { events, emit: (e: IngestEvent) => events.push(e), types: () => events.map((e) => e.type) };
}

async function setup(entries: Record<string, Entry>, root = 'SD') {
  const db = await freshDb();
  const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 5 });
  const rec = recorder();
  const library = await engine.open(tree(root, entries), rec.emit);
  return { db, engine, library, ...rec };
}

const emerald = makeGbaRom({ title: 'POKEMON EMER', gameCode: 'BPEE', seed: 1 });
const tetris = makeGbRom({ title: 'TETRIS', seed: 2 });
const zelda = makeGbRom({ title: 'ZELDA', cgbFlag: 0x80, seed: 3 });
const label = (n: number) => testPng(new Uint8Array([n, n, n]));

describe('open', () => {
  it('emits layout, progress, ready (after the DB write), crc and done in order', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 5 });
    const { events, emit, types } = recorder();
    let atReady: unknown;
    const library = await engine.open(
      tree('SD', { 'Roms/GBA/Emerald.gba': emerald, 'Roms/GB/Tetris.gb': tetris }),
      (e) => {
        emit(e);
        // `ready` means "the grid can load now": the carts are already committed.
        if (e.type === 'ready') atReady = db.getAll('carts');
      },
    );
    expect(library).toBe('SD');
    expect((await (atReady as Promise<unknown[]>)).length).toBe(2);
    await engine.whenIdle();
    expect(types()).toEqual(['layout', 'progress', 'progress', 'ready', 'crc', 'progress', 'done']);
    expect(events[0]).toEqual({ type: 'layout', layout: 'onion' });
    expect(events[1]).toEqual({ type: 'progress', phase: 'list', done: 2, total: 2 });
    expect(events[2]).toEqual({ type: 'progress', phase: 'headers', done: 2, total: 2 });
    expect(events[3]).toEqual({ type: 'ready', library: 'SD', carts: 2, skipped: [] });
    const crcs = events.find((e) => e.type === 'crc');
    expect(crcs).toEqual({
      type: 'crc',
      items: expect.arrayContaining([
        { id: 'GBA/Emerald', crc: hex(emerald) },
        { id: 'GB/Tetris', crc: hex(tetris) },
      ]) as unknown,
    });
  });

  it('stores header fields, size, mtime and the first 0x150 bytes; CRCs land on the cart records', async () => {
    const { db, engine } = await setup({
      'Roms/GBA/Emerald.gba': { bytes: emerald, lastModified: 1234 },
      'Roms/GBC/Zelda.gbc': zelda,
    });
    const before = await db.get('carts', ['SD', 'GBA/Emerald']);
    expect(before).toMatchObject({
      library: 'SD',
      id: 'GBA/Emerald',
      system: 'GBA',
      stem: 'Emerald',
      key: 'Emerald',
      path: 'SD/Roms/GBA/Emerald.gba',
      size: emerald.length,
      lastModified: 1234,
      title: 'POKEMON EMER',
      gameCode: 'BPEE',
    });
    expect(before!.header).toEqual(emerald.subarray(0, 0x150));
    expect(before!.headerWarning).toBeUndefined();
    const z = await db.get('carts', ['SD', 'GBC/Zelda']);
    expect(z).toMatchObject({ title: 'ZELDA', cgbFlag: 0x80 });
    await engine.whenIdle();
    expect((await db.get('carts', ['SD', 'GBA/Emerald']))!.crc).toBe(hex(emerald));
    expect((await db.get('carts', ['SD', 'GBC/Zelda']))!.crc).toBe(hex(zelda));
  });

  it('reports unreadable ROMs as skipped and keeps going', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db));
    const { events, emit } = recorder();
    const dir = failing(
      tree('SD', { 'Roms/GBA/A.gba': emerald, 'Roms/GBA/B.gba': emerald, 'Roms/GBA/c.zip': 'PK' }),
      new Set(['SD/Roms/GBA/A.gba']),
    );
    await engine.open(dir, emit);
    expect(events.find((e) => e.type === 'ready')).toEqual({
      type: 'ready',
      library: 'SD',
      carts: 1,
      skipped: [
        { path: 'SD/Roms/GBA/A.gba', reason: 'unreadable' },
        { path: 'SD/Roms/GBA/c.zip', reason: 'zipped' },
      ],
    });
    expect((await db.get('libraries', 'SD'))!.skipped).toHaveLength(2);
    await engine.stop();
  });

  it('a second open of the same folder replaces its carts (removed files go) and keeps the stored handle', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db));
    const handle = { kind: 'directory', name: 'SD' };
    await engine.open(tree('SD', { 'A.gba': emerald, 'B.gba': emerald }), () => {}, handle);
    await engine.whenIdle();
    await engine.open(tree('SD', { 'A.gba': emerald }), () => {});
    await engine.whenIdle();
    expect((await db.getAll('carts')).map((c) => c.id)).toEqual(['GBA/A']);
    expect((await db.get('libraries', 'SD'))!.hasHandle).toBe(true);
    expect(await db.get('handles', 'SD')).toEqual(handle);
  });

  it('library id is the root folder name, one library per root', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db));
    await engine.open(tree('One', { 'A.gba': emerald }), () => {});
    await engine.open(tree('Two', { 'B.gb': tetris }), () => {});
    await engine.whenIdle();
    expect((await db.getAllKeys('libraries')).sort()).toEqual(['One', 'Two']);
    expect((await db.getAll('carts')).map((c) => [c.library, c.id])).toEqual([
      ['One', 'GBA/A'],
      ['Two', 'GB/B'],
    ]);
  });
});

describe('SD card import', () => {
  const sd: Record<string, Entry> = {
    'Roms/GBA/Pokemon Emerald.gba': emerald,
    'Roms/GB/Tetris.gb': tetris,
    'Roms/GBC/Zelda.gbc': zelda,
    'Labels/GBA/pokemon emerald.PNG': label(1),
    'Labels/GBC/Zelda.png': label(2),
    'Labels/GB/Nothing Here.png': label(3),
    // Same bytes as Zelda's: stored once.
    'Labels/GB/Tetris.png': label(2),
    'Labels/cart_shell.txt': 'Tetris = auto\nPokemon Emerald = rounded FF0000 glitter\nbroken line\n',
    'App/slot-mini/data/cart_shell.txt': 'Tetris = notched 00ff00 clear\nZelda = rounded 0000ff solid\n',
  };

  it('imports labels into blobs (deduplicated) and both shell files as raw text', async () => {
    const { db, engine } = await setup(sd);
    const lib = (await db.get('libraries', 'SD'))!;
    expect(lib.userShells).toBe(sd['Labels/cart_shell.txt']);
    expect(lib.systemShells).toBe(sd['App/slot-mini/data/cart_shell.txt']);
    expect(lib.userShellsUnreadable).toBeUndefined();
    const imported = await db.getAll('importedLabels');
    expect(imported.map((r) => [r.lookup, r.name])).toEqual([
      ['GB/nothing here.png', 'Nothing Here.png'],
      ['GB/tetris.png', 'Tetris.png'],
      ['GBA/pokemon emerald.png', 'pokemon emerald.PNG'],
      ['GBC/zelda.png', 'Zelda.png'],
    ]);
    expect(await db.count('blobs')).toBe(3);
    expect(engine.report.unpairedLabels).toEqual(['SD/Labels/GB/Nothing Here.png']);
    expect(lib.unpairedLabels).toEqual(['SD/Labels/GB/Nothing Here.png']);
  });

  it('derives views: auto in the user file removes the system choice; labels pair case-insensitively', async () => {
    const { db } = await setup(sd);
    const store = createStore(db);
    const { views } = await store.load('SD');
    const by = Object.fromEntries(views.map((v) => [v.rom.id, v]));
    expect(views.map((v) => v.rom.id)).toEqual(['GBA/Pokemon Emerald', 'GB/Tetris', 'GBC/Zelda']);

    expect(by['GBA/Pokemon Emerald']!.shell).toEqual({
      outline: 'rounded',
      colour: 'ff0000',
      finish: 'glitter',
    });
    expect(by['GBA/Pokemon Emerald']!.shellSource).toBe('imported');
    expect(by['GB/Tetris']!.shell).toBeUndefined();
    expect(by['GB/Tetris']!.shellSource).toBe('default');
    expect(by['GBC/Zelda']!.shell).toEqual({ outline: 'rounded', colour: '0000ff', finish: 'solid' });

    const em = by['GBA/Pokemon Emerald']!;
    expect(em.labelSource).toBe('imported');
    expect(em.label).toMatchObject({ kind: 'art', origin: 'sd-import' });
    const art = em.label!.kind === 'art' ? em.label!.art : '';
    expect(await store.getBlob(art)).toEqual(label(1));
    expect(by['GB/Tetris']!.labelSource).toBe('imported');
  });

  it('an undecodable user file is flagged and read as empty; the system file still applies', async () => {
    const { db } = await setup({ ...sd, 'Labels/cart_shell.txt': NOT_UTF8 });
    const lib = (await db.get('libraries', 'SD'))!;
    expect(lib.userShellsUnreadable).toBe(true);
    expect(lib.userShells).toBeUndefined();
    const { views } = await createStore(db).load('SD');
    const tetrisView = views.find((v) => v.rom.id === 'GB/Tetris')!;
    expect(tetrisView.shell).toEqual({ outline: 'notched', colour: '00ff00', finish: 'clear' });
    expect(tetrisView.shellSource).toBe('imported');
  });

  it('an undecodable system file is read as empty', async () => {
    const { db } = await setup({ ...sd, 'App/slot-mini/data/cart_shell.txt': NOT_UTF8 });
    expect((await db.get('libraries', 'SD'))!.systemShells).toBeUndefined();
    const { views } = await createStore(db).load('SD');
    expect(views.find((v) => v.rom.id === 'GBC/Zelda')!.shellSource).toBe('default');
  });

  it('an NFD label file does not pair with an NFC ROM name (as on the device), and is reported', async () => {
    const nfc = 'Pokémon Ruby';
    const nfd = 'Pokémon Ruby';
    const { db, engine } = await setup({
      [`Roms/GBA/${nfc}.gba`]: emerald,
      [`Labels/GBA/${nfd}.png`]: label(9),
    });
    expect(engine.report.unpairedLabels).toEqual([`SD/Labels/GBA/${nfd}.png`]);
    const { views } = await createStore(db).load('SD');
    expect(views[0]!.label).toBeUndefined();
    expect(views[0]!.labelSource).toBe('default');
  });

  it('a label that is not a well-formed PNG is skipped, so its cart keeps the text label (as on the device)', async () => {
    const broken = label(4).slice();
    broken[broken.length - 20]! ^= 0xff; // inside the IDAT chunk: its CRC no longer matches
    const { db } = await setup({
      'Roms/GBA/Pokemon Emerald.gba': emerald,
      'Roms/GB/Tetris.gb': tetris,
      'Labels/GBA/Pokemon Emerald.png': broken,
      'Labels/GB/Tetris.png': new TextEncoder().encode('not a png at all'),
    });
    const lib = (await db.get('libraries', 'SD'))!;
    expect(lib.skipped).toEqual([
      { path: 'SD/Labels/GB/Tetris.png', reason: 'not-a-png' },
      { path: 'SD/Labels/GBA/Pokemon Emerald.png', reason: 'not-a-png' },
    ]);
    expect(await db.count('importedLabels')).toBe(0);
    const { views } = await createStore(db).load('SD');
    for (const v of views) expect(v.label, v.rom.id).toBeUndefined();
  });

  it('a full disk stops the label import and says so, instead of calling the label unreadable', async () => {
    const db = await freshDb();
    const transaction = db.transaction.bind(db);
    db.transaction = ((names: unknown, mode?: IDBTransactionMode) => {
      if (names === 'blobs' && mode === 'readwrite')
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return transaction(names as 'blobs', mode);
    }) as typeof db.transaction;
    const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 5 });
    const rec = recorder();
    const opened = engine.open(
      tree('SD', { 'Roms/GB/Tetris.gb': tetris, 'Labels/GB/Tetris.png': label(5) }),
      rec.emit,
    );
    await expect(opened).rejects.toMatchObject({ name: 'QuotaExceededError' });
    const error = rec.events.find((e) => e.type === 'error');
    expect(error).toEqual({ type: 'error', message: 'QuotaExceededError: The quota has been exceeded.' });
  });

  it('no Labels/ folder: no import, no shell text', async () => {
    const { db, engine } = await setup({
      'Roms/GBA/A.gba': emerald,
      'App/slot-mini/data/cart_shell.txt': 'A = rounded 000000 solid\n',
    });
    const lib = (await db.get('libraries', 'SD'))!;
    expect(lib.systemShells).toBeUndefined();
    expect(lib.userShells).toBeUndefined();
    expect(engine.report.unpairedLabels).toEqual([]);
  });
});

describe('CRC32', () => {
  it('crcOfFile matches the one-shot CRC across chunk boundaries', async () => {
    expect(await crcOfFile(new Blob([new TextEncoder().encode('123456789')]))).toBe('cbf43926');
    expect(await crcOfFile(new Blob([]))).toBe('00000000');
    const big = makeGbaRom({ size: CRC_CHUNK + 1, seed: 7 });
    for (const size of [1, 63, 64, 65, 1000]) {
      const bytes = big.subarray(0, size);
      for (const chunk of [1, 7, 64, 65, CRC_CHUNK]) {
        expect(await crcOfFile(new Blob([bytes as BlobPart]), chunk), `size ${size} chunk ${chunk}`).toBe(
          hex(bytes),
        );
      }
    }
    // Exactly one chunk, and one byte over.
    expect(await crcOfFile(new Blob([big.subarray(0, CRC_CHUNK) as BlobPart]))).toBe(
      hex(big.subarray(0, CRC_CHUNK)),
    );
    expect(await crcOfFile(new Blob([big as BlobPart]))).toBe(hex(big));
  });

  it('a second open hits the crcs cache (no recomputation); a changed mtime misses it', async () => {
    const db = await freshDb();
    const entries = {
      'Roms/GBA/A.gba': { bytes: emerald, lastModified: 1 },
      'Roms/GB/B.gb': { bytes: tetris, lastModified: 1 },
    };
    const first = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 1 });
    await first.open(tree('SD', entries), () => {});
    await first.whenIdle();
    expect(await db.count('crcs')).toBe(2);

    const second = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 1 });
    const rec = recorder();
    await second.open(tree('SD', entries), rec.emit);
    // Known before `ready`: the carts are written with their cached CRCs.
    expect((await db.get('carts', ['SD', 'GBA/A']))!.crc).toBe(hex(emerald));
    await second.whenIdle();
    expect(rec.types()).toEqual(['layout', 'progress', 'progress', 'ready', 'done']);

    const third = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 1 });
    const rec3 = recorder();
    await third.open(
      tree('SD', { ...entries, 'Roms/GBA/A.gba': { bytes: emerald, lastModified: 2 } }),
      rec3.emit,
    );
    await third.whenIdle();
    const crcEvents = rec3.events.filter((e) => e.type === 'crc');
    expect(crcEvents).toEqual([{ type: 'crc', items: [{ id: 'GBA/A', crc: hex(emerald) }] }]);
    expect(await db.count('crcs')).toBe(3);
  });

  it('crcOf jumps the queue and is cached', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 60_000, crcFlushCount: 1_000 });
    const entries: Record<string, Entry> = {};
    for (let i = 0; i < 40; i++)
      entries[`R${String(i).padStart(2, '0')}.gba`] = makeGbaRom({ size: 64 * 1024, seed: i });
    const rec = recorder();
    await engine.open(tree('SD', entries), rec.emit);
    const last = 'GBA/R39';
    const crc = await engine.crcOf('SD', last);
    expect(crc).toBe(hex(entries['R39.gba'] as Uint8Array));
    // Flushed at once (not after 60 s), and long before the rest of the queue.
    const firstCrc = rec.events.find((e) => e.type === 'crc');
    expect(firstCrc?.type === 'crc' && firstCrc.items.map((x) => x.id)).toContain(last);
    expect(firstCrc?.type === 'crc' && firstCrc.items.length).toBeLessThan(5);
    expect((await db.get('carts', ['SD', last]))!.crc).toBe(crc);
    expect(await engine.crcOf('SD', last)).toBe(crc);
    await engine.whenIdle();
    expect(rec.types().at(-1)).toBe('done');
    expect((await db.getAll('carts')).every((c) => c.crc)).toBe(true);
  });

  it('crcOf without an open folder uses the stored CRC, or explains', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db));
    await engine.open(tree('SD', { 'A.gba': emerald, 'B.gba': makeGbaRom({ seed: 9 }) }), () => {});
    await engine.whenIdle();
    const fresh = new IngestEngine(() => Promise.resolve(db));
    expect(await fresh.crcOf('SD', 'GBA/A')).toBe(hex(emerald));
    await db.put('carts', { ...(await db.get('carts', ['SD', 'GBA/B']))!, crc: undefined });
    await expect(fresh.crcOf('SD', 'GBA/B')).rejects.toThrow(/not open/);
    await expect(fresh.crcOf('SD', 'GBA/Nope')).rejects.toThrow(/No cart/);
  });

  it('a new open stops the previous pass', async () => {
    const db = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 1 });
    const one = recorder();
    const many: Record<string, Entry> = {};
    for (let i = 0; i < 30; i++) many[`R${i}.gba`] = makeGbaRom({ size: 32 * 1024, seed: i });
    await engine.open(tree('One', many), one.emit);
    await engine.open(tree('Two', { 'A.gba': emerald }), () => {});
    await engine.whenIdle();
    expect(one.types()).not.toContain('done');
  });

  it('CrcQueue: one job at a time, cancel rejects waiters', async () => {
    const seen: string[] = [];
    const q = new CrcQueue((id) => void seen.push(id));
    q.add('a', new Blob(['a']));
    q.add('b', new Blob(['b']));
    q.add('a', new Blob(['ignored']));
    expect(q.pending).toBe(2);
    const b = q.prioritise('b')!;
    expect(await b).toBe(hex(new TextEncoder().encode('b')));
    await q.start();
    expect(seen).toEqual(['b', 'a']);
    expect(q.prioritise('a')).toBeUndefined();

    const q2 = new CrcQueue(() => {});
    q2.add('x', new Blob(['x']));
    q2.add('y', new Blob(['y']));
    const y = q2.prioritise('y')!;
    q2.cancel();
    await expect(y).rejects.toThrow('cancelled');
  });

  it('mapLimit keeps order and bounds concurrency', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });
});

describe('performance', () => {
  it('1000 synthetic ROMs: listed, headers read and written to the DB', async () => {
    const entries: Record<string, Entry> = {};
    for (let i = 0; i < 500; i++) {
      entries[`Roms/GBA/Game ${String(i).padStart(4, '0')}.gba`] = makeGbaRom({ size: 4096, seed: i });
      entries[`Roms/GB/Game ${String(i).padStart(4, '0')}.gb`] = makeGbRom({ size: 4096, seed: i });
    }
    const dir = tree('SD', entries);
    const db: CartArtDb = await freshDb();
    const engine = new IngestEngine(() => Promise.resolve(db));
    const t0 = performance.now();
    let tReady = 0;
    await engine.open(dir, (e) => {
      if (e.type === 'ready') tReady = performance.now();
    });
    const ready = tReady - t0;
    await engine.whenIdle();
    const idle = performance.now() - t0;
    const t1 = performance.now();
    const { views } = await createStore(db).load('SD');
    const load = performance.now() - t1;
    console.log(
      `[perf] 1000 ROMs: ready ${ready.toFixed(0)} ms, all CRCs ${idle.toFixed(0)} ms, store.load ${load.toFixed(0)} ms`,
    );
    expect(views).toHaveLength(1000);
    expect(views.every((v) => v.rom.crc)).toBe(true);
    expect(ready).toBeLessThan(5000);
  }, 30_000);
});
