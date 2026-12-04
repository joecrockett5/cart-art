import { describe, expect, it } from 'vitest';
import { IngestEngine } from '../ingest/engine';
import { freshDb, freshDbName, tree } from '../test/fs';
import type { Entry } from '../test/fs';
import { makeGbaRom, makeGbRom } from '../test/roms';
import { DEFAULT_SETTINGS } from '../types';
import type { CartView, ShellChoice } from '../types';
import { openCartArtDb } from './schema';
import type { CartArtDb } from './schema';
import { createStore } from './store';
import { testPng } from '../test/png';

const red: ShellChoice = { outline: 'rounded', colour: 'ff0000', finish: 'solid' };
const blue: ShellChoice = { outline: 'notched', colour: '0000ff', finish: 'clear' };
const labelBytes = testPng(new Uint8Array([1, 2, 3]));

const SD: Record<string, Entry> = {
  'Roms/GBC/Zelda.gbc': makeGbRom({ cgbFlag: 0x80 }),
  'Roms/GB/Tetris.gb': makeGbRom(),
  'Roms/GBA/Tetris.gba': makeGbaRom(),
  'Roms/GBA/Advance Wars.gba': makeGbaRom({ seed: 2 }),
  'Roms/GBA/ leading space.gba': makeGbaRom({ seed: 3 }),
  'Labels/GBA/Advance Wars.png': labelBytes,
  'Labels/cart_shell.txt': 'Zelda = rounded 00ff00 glitter\n',
};

async function ingest(db: CartArtDb, entries = SD, root = 'SD') {
  const engine = new IngestEngine(() => Promise.resolve(db));
  await engine.open(tree(root, entries), () => {});
  await engine.whenIdle();
}

async function setup() {
  const name = freshDbName();
  const db = await openCartArtDb(name);
  await ingest(db);
  return { db, name, store: createStore(db) };
}

const byId = (views: CartView[]) => Object.fromEntries(views.map((v) => [v.rom.id, v]));

describe('load', () => {
  it('derives views sorted GBA, GB, GBC then stem, with sources and shellEditable', async () => {
    const { store } = await setup();
    const { library, views } = await store.load('SD');
    expect(library.id).toBe('SD');
    expect(views.map((v) => v.rom.id)).toEqual([
      'GBA/ leading space',
      'GBA/Advance Wars',
      'GBA/Tetris',
      'GB/Tetris',
      'GBC/Zelda',
    ]);
    const v = byId(views);
    expect(v['GBA/Tetris']).toMatchObject({
      shellSource: 'default',
      labelSource: 'default',
      label: undefined,
    });
    expect(v['GBA/Tetris']!.shell).toBeUndefined();
    expect(v['GBC/Zelda']).toMatchObject({
      shell: { outline: 'rounded', colour: '00ff00', finish: 'glitter' },
      shellSource: 'imported',
    });
    expect(v['GBA/Advance Wars']).toMatchObject({
      labelSource: 'imported',
      label: { kind: 'art', origin: 'sd-import' },
    });
    // A stem with leading whitespace could never round-trip through cart_shell.txt.
    expect(v['GBA/ leading space']!.shellEditable).toBe(false);
    expect(v['GBA/Tetris']!.shellEditable).toBe(true);
    expect('library' in v['GBA/Tetris']!.rom).toBe(false);
  });

  it('unknown library: a clear error', async () => {
    const store = createStore(await freshDb());
    await expect(store.load('Nope')).rejects.toThrow(/No library/);
    expect(await store.lastLibrary()).toBeUndefined();
  });
});

describe('shell edits', () => {
  it('are keyed by NFC key and shared across systems (D13)', async () => {
    const { store } = await setup();
    const views = await store.setShell('SD', 'Tetris', { shell: red });
    expect(views.map((v) => v.rom.id)).toEqual(['GBA/Tetris', 'GB/Tetris']);
    for (const v of views) expect(v).toMatchObject({ shell: red, shellSource: 'edited' });
    const all = byId((await store.load('SD')).views);
    expect(all['GB/Tetris']!.shell).toEqual(red);
    expect(all['GBA/Advance Wars']!.shellSource).toBe('default');
  });

  it("'default' overrides an imported line with the header default", async () => {
    const { store } = await setup();
    const [z] = await store.setShell('SD', 'Zelda', { shell: 'default' });
    expect(z!.shell).toBeUndefined();
    expect(z!.shellSource).toBe('edited');
    const [back] = await store.setShell('SD', 'Zelda', undefined);
    expect(back).toMatchObject({ shellSource: 'imported', shell: { colour: '00ff00' } });
  });

  it('an NFD stem edits the NFC key', async () => {
    const db = await freshDb();
    await ingest(db, { [`Pokémon.gba`]: makeGbaRom(), 'Pokémon.gb': makeGbRom() }, 'Plain');
    const store = createStore(db);
    const views = await store.setShell('Plain', 'Pokémon', { shell: blue });
    expect(views.map((v) => v.rom.id)).toEqual(['GBA/Pokémon', 'GB/Pokémon']);
    expect(views[0]!.rom.stem).toBe('Pokémon');
    expect(views.every((v) => v.shellSource === 'edited')).toBe(true);
  });

  it('setShell refuses keys that cannot hold a line; setShells skips them', async () => {
    const { store } = await setup();
    await expect(store.setShell('SD', ' leading space', { shell: red })).rejects.toThrow(RangeError);
    const views = await store.setShells('SD', ['Tetris', ' leading space', 'Zelda', 'Tetris'], {
      shell: blue,
    });
    expect(views.map((v) => v.rom.id)).toEqual(['GBA/Tetris', 'GB/Tetris', 'GBC/Zelda']);
    expect(views.every((v) => v.shellSource === 'edited')).toBe(true);
    const cleared = await store.setShells('SD', ['Tetris', 'Zelda'], undefined);
    expect(cleared.map((v) => v.shellSource)).toEqual(['default', 'default', 'imported']);
  });

  it('edits on an unknown library are refused', async () => {
    const { store } = await setup();
    await expect(store.setShell('Other', 'Tetris', { shell: red })).rejects.toThrow(/No library/);
    await expect(store.setLabel('SD', 'GBA/Nope', { kind: 'none' })).rejects.toThrow(/No cart/);
  });
});

describe('label edits', () => {
  it('label sources: edited, online, imported; clearing returns to the import', async () => {
    const { store } = await setup();
    const art = await store.putBlob(new Uint8Array([1, 2, 3]), 'image/png');
    let v = await store.setLabel('SD', 'GBA/Advance Wars', {
      kind: 'art',
      origin: 'upload',
      original: art,
      art,
    });
    expect(v.labelSource).toBe('edited');
    v = await store.setLabel('SD', 'GBA/Advance Wars', { kind: 'text' });
    expect(v).toMatchObject({ labelSource: 'edited', label: { kind: 'text' } });
    v = await store.setLabel('SD', 'GBA/Advance Wars', { kind: 'art', origin: 'online', original: art, art });
    expect(v.labelSource).toBe('online');
    v = await store.setLabel('SD', 'GBA/Advance Wars', undefined);
    expect(v).toMatchObject({ labelSource: 'imported', label: { kind: 'art', origin: 'sd-import' } });
    // A cropped import is an edit.
    const imported = v.label!.kind === 'art' ? v.label!.original : '';
    v = await store.setLabel('SD', 'GBA/Advance Wars', {
      kind: 'art',
      origin: 'sd-import',
      original: imported,
      crop: { zoom: 2, cx: 0.5, cy: 0.5 },
      art,
    });
    expect(v.labelSource).toBe('edited');
  });

  it('label edits are per cart, not per key', async () => {
    const { store } = await setup();
    await store.setLabel('SD', 'GBA/Tetris', { kind: 'none' });
    const v = byId((await store.load('SD')).views);
    expect(v['GBA/Tetris']!.label).toEqual({ kind: 'none' });
    expect(v['GB/Tetris']!.label).toBeUndefined();
  });
});

describe('persistence and reset', () => {
  it('edits survive a fresh createStore on the same database, and a re-scan of the folder', async () => {
    const { db, name, store } = await setup();
    await store.setShell('SD', 'Tetris', { shell: red });
    await store.setLabel('SD', 'GBC/Zelda', { kind: 'text' });
    const again = createStore(await openCartArtDb(name));
    let v = byId((await again.load('SD')).views);
    expect(v['GB/Tetris']).toMatchObject({ shell: red, shellSource: 'edited' });
    expect(v['GBC/Zelda']!.label).toEqual({ kind: 'text' });
    await ingest(db);
    v = byId((await createStore(db).load('SD')).views);
    expect(v['GBA/Tetris']!.shell).toEqual(red);
    expect(v['GBC/Zelda']!.labelSource).toBe('edited');
  });

  it('resetCart removes its label edit and its key’s shell edit (for every system sharing the key)', async () => {
    const { store } = await setup();
    await store.setShell('SD', 'Tetris', { shell: red });
    await store.setLabel('SD', 'GBA/Tetris', { kind: 'text' });
    await store.setLabel('SD', 'GB/Tetris', { kind: 'none' });
    const views = await store.resetCart('SD', 'GBA/Tetris');
    const v = byId(views);
    expect(Object.keys(v)).toEqual(['GBA/Tetris', 'GB/Tetris']);
    expect(v['GBA/Tetris']).toMatchObject({
      shellSource: 'default',
      labelSource: 'default',
      label: undefined,
    });
    expect(v['GB/Tetris']).toMatchObject({ shellSource: 'default', label: { kind: 'none' } });
    await expect(store.resetCart('SD', 'GBA/Nope')).rejects.toThrow(/No cart/);
  });

  it('resetAll removes every edit of the library only', async () => {
    const { db, store } = await setup();
    await ingest(db, { 'A.gba': makeGbaRom() }, 'Other');
    await store.setShell('SD', 'Zelda', { shell: red });
    await store.setLabel('SD', 'GBA/Advance Wars', { kind: 'none' });
    await store.setShell('Other', 'A', { shell: blue });
    const snap = await store.resetAll('SD');
    const v = byId(snap.views);
    expect(v['GBC/Zelda']!.shellSource).toBe('imported');
    expect(v['GBA/Advance Wars']!.labelSource).toBe('imported');
    expect(v['GBA/Advance Wars']!.hasImportedLabel).toBe(true);
    expect(v['GB/Tetris']!.hasImportedLabel).toBe(false);
    expect((await store.load('Other')).views[0]!.shell).toEqual(blue);
  });
});

describe('blobs, settings, lastLibrary', () => {
  it('blobs are content-addressed and deduplicated', async () => {
    const db = await freshDb();
    const store = createStore(db);
    const a = await store.putBlob(new Uint8Array([1, 2, 3]), 'image/png');
    const b = await store.putBlob(new Uint8Array([1, 2, 3]), 'image/png');
    const c = await store.putBlob(new Uint8Array([1, 2, 4]), 'image/png');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    // SHA-256 of 01 02 03.
    expect(a).toBe('039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
    expect(await db.count('blobs')).toBe(2);
    expect(await store.getBlob(c)).toEqual(new Uint8Array([1, 2, 4]));
    await expect(store.getBlob('00')).rejects.toThrow();
  });

  it('settings fall back to the defaults and persist', async () => {
    const name = freshDbName();
    const store = createStore(await openCartArtDb(name));
    expect(await store.getSettings()).toEqual(DEFAULT_SETTINGS);
    const s = { ...DEFAULT_SETTINGS, fillPercent: 75, shadow: false };
    await store.saveSettings(s);
    expect(await createStore(await openCartArtDb(name)).getSettings()).toEqual(s);
  });

  it('settings saved before image sizes existed open at 1000 px, and odd sizes snap to an offered one', async () => {
    const name = freshDbName();
    const db = await openCartArtDb(name);
    // A 0.3.0 record: no sizePx.
    const { sizePx: _, ...old } = { ...DEFAULT_SETTINGS, fillPercent: 80 };
    await db.put('settings', old as typeof DEFAULT_SETTINGS, 'settings');
    const store = createStore(db);
    expect(await store.getSettings()).toEqual({ ...DEFAULT_SETTINGS, fillPercent: 80, sizePx: 1000 });
    await store.saveSettings({ ...DEFAULT_SETTINGS, sizePx: 510 });
    expect((await store.getSettings()).sizePx).toBe(512);
    await store.saveSettings({ ...DEFAULT_SETTINGS, sizePx: 256 });
    expect((await createStore(await openCartArtDb(name)).getSettings()).sizePx).toBe(256);
  });

  it('settings saved before background colours existed open transparent, and bad colours are dropped', async () => {
    const name = freshDbName();
    const db = await openCartArtDb(name);
    // A 0.5.0 record: no background.
    const { background: _, ...old } = { ...DEFAULT_SETTINGS, shadow: false };
    await db.put('settings', old as typeof DEFAULT_SETTINGS, 'settings');
    const store = createStore(db);
    expect(await store.getSettings()).toEqual({ ...DEFAULT_SETTINGS, shadow: false, background: '' });
    await store.saveSettings({ ...DEFAULT_SETTINGS, background: '#FFF' });
    expect((await store.getSettings()).background).toBe('#ffffff');
    await store.saveSettings({ ...DEFAULT_SETTINGS, background: 'purple' });
    expect((await store.getSettings()).background).toBe('');
    await store.saveSettings({ ...DEFAULT_SETTINGS, background: '#102030' });
    expect((await createStore(await openCartArtDb(name)).getSettings()).background).toBe('#102030');
  });

  it('lastLibrary is the most recently opened', async () => {
    const db = await freshDb();
    const store = createStore(db);
    await ingest(db, { 'A.gba': makeGbaRom() }, 'First');
    await new Promise((r) => setTimeout(r, 2));
    await ingest(db, { 'A.gba': makeGbaRom() }, 'Second');
    expect((await store.lastLibrary())?.id).toBe('Second');
  });
});

describe('schema v1 → v2', () => {
  it("moves each library's folder handle out of its record into the handles store", async () => {
    const { openDB } = await import('idb');
    const name = freshDbName();
    // A v1 database as 0.3.x left it: the handle sits on the library record.
    const v1 = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('libraries', { keyPath: 'id' });
      },
    });
    const handle = { kind: 'directory', name: 'SDCARD' };
    await v1.put('libraries', { id: 'SDCARD', layout: 'onion', openedAt: 1, skipped: [], handle });
    await v1.put('libraries', { id: 'PICKED', layout: 'plain', openedAt: 2, skipped: [] });
    v1.close();

    const db = await openCartArtDb(name);
    const sd = await db.get('libraries', 'SDCARD');
    expect(sd).toEqual({ id: 'SDCARD', layout: 'onion', openedAt: 1, skipped: [], hasHandle: true });
    expect(await db.get('handles', 'SDCARD')).toEqual(handle);
    expect(await db.get('libraries', 'PICKED')).toEqual({
      id: 'PICKED',
      layout: 'plain',
      openedAt: 2,
      skipped: [],
    });
    expect(await db.get('handles', 'PICKED')).toBeUndefined();
    db.close();
  });
});
