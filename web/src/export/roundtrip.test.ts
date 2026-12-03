// The `Labels/` export round trip (brief §5.5, §8): a synthetic slot-mini SD card goes through the real ingest, the
// real store, and the real `Labels/` exporter; the zip is merged back into the card's `Labels/` (as the user is told
// to do) and the card is imported again into a fresh database. Every cart must come back the same: shell choice,
// label kind and label bytes.
//
// The exported `Labels/cart_shell.txt`, the card's system file and the carts slot-mini should see are written to
// crates/cart-render/tests/fixtures/labels-export/, where crates/cart-render/tests/export_roundtrip.rs reads them
// with slot-mini's own parser and scanner. `UPDATE_FIXTURES=1` rewrites them; otherwise they must match byte for byte.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { toValue } from '../format/cartShell';
import { IngestEngine } from '../ingest/engine';
import type { StoreApi } from '../services';
import type { CartArtDb } from '../store/schema';
import { createStore } from '../store/store';
import { freshDb, tree } from '../test/fs';
import type { Entry } from '../test/fs';
import { testPng, testPngPayload } from '../test/png';
import { makeGbaRom, makeGbRom } from '../test/roms';
import type { CartView, Crop, LabelState, ShellChoice } from '../types';
import { LABELS_ZIP_NAME, createExporter, dbImportedLabels, dbShellEdits } from './client';
import { FakeWorker, recordingSave } from './harness.testing';
import { readZip, sameBytes } from './readZip.testing';

// Through a function, so Vite does not treat the literal as an asset URL.
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const FIXTURES = here('../../../crates/cart-render/tests/fixtures/labels-export/');
const UPDATE = process.env.UPDATE_FIXTURES === '1';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);
/** PNG-ish payloads that name what they stand for. The importer and exporter never decode labels. */
const png = (name: string) => testPng(name);
/** Every byte of a label, readably: its signature bytes, then its name. */
const named = (b: Uint8Array) => {
  const payload = testPngPayload(b);
  return payload ? `test PNG ${dec(payload)}` : `${b.length} bytes, not a test PNG`;
};

// ---- the card

/** NFC on disk: Unicode, an en dash, brackets and dots (`Path::file_stem` keeps `.v1.2`). */
const EMERALD = 'Pokémon – Émeraude (FR) [!].v1.2'.normalize('NFC');
/** NFD on disk (as macOS writes it): the key is its NFC form, the label file keeps the NFD spelling. */
const PINBALL_NFD = 'Pokémon Pinball (NFD)'.normalize('NFD');
const PINBALL_NFC = PINBALL_NFD.normalize('NFC');
const ZELDA = 'Zelda DX (v1.1)';
/** The card's label for ZELDA, spelled in another case (pairs on the device, which lower-cases names). */
const ZELDA_CARD_LABEL = 'ZELDA DX (v1.1).PNG';

const SYSTEM_SHELLS =
  'Golden Sun = auto 00ff00 solid\n' +
  'Tetris (World) (Rev 1) = rounded 00ff00 clear\n' +
  'Wario Land 3 = notched 0000ff glitter\n';

const USER_SHELLS =
  '# my shells\n' +
  'Advance Wars (USA) = auto 3366ff clear\n' +
  `${PINBALL_NFD} = notched 112233 solid\n` +
  'Dr. Mario [!] = notched cc0000 solid\n' +
  'broken line\n' +
  'Shantae = notched 000000 solid\n' +
  'Wario Land 3 = auto\n';

const CARD: Record<string, Entry> = {
  [`Roms/GBA/${EMERALD}.gba`]: makeGbaRom({ title: 'POKEMON EMER', gameCode: 'BPEF', seed: 1 }),
  'Roms/GBA/Advance Wars (USA).gba': makeGbaRom({ title: 'ADVANCEWARS', gameCode: 'AWRE', seed: 2 }),
  'Roms/GBA/Golden Sun.gba': makeGbaRom({ title: 'Golden_Sun_A', gameCode: 'AGSE', seed: 3 }),
  [`Roms/GB/${PINBALL_NFD}.gb`]: makeGbRom({ title: 'POKEPINBALL', seed: 4 }),
  'Roms/GB/Tetris (World) (Rev 1).gb': makeGbRom({ title: 'TETRIS', seed: 5 }),
  'Roms/GB/Dr. Mario [!].gb': makeGbRom({ title: 'DR.MARIO', seed: 6 }),
  [`Roms/GBC/${ZELDA}.gbc`]: makeGbRom({ title: 'ZELDA', cgbFlag: 0x80, seed: 7 }),
  'Roms/GBC/Shantae.gbc': makeGbRom({ title: 'SHANTAE', cgbFlag: 0xc0, seed: 8 }),
  'Roms/GBC/Wario Land 3.gbc': makeGbRom({ title: 'WARIOLAND3', cgbFlag: 0x80, seed: 9 }),
  'Labels/GBA/Advance Wars (USA).png': png('advance-wars-card'),
  [`Labels/GB/${PINBALL_NFD}.png`]: png('pinball-card'),
  [`Labels/GBC/${ZELDA_CARD_LABEL}`]: png('zelda-card-old'),
  'Labels/GBC/Shantae.png': png('shantae-card'),
  'Labels/cart_shell.txt': USER_SHELLS,
  'App/slot-mini/data/cart_shell.txt': SYSTEM_SHELLS,
};

// ---- helpers

async function ingest(entries: Record<string, Entry>): Promise<{ db: CartArtDb; store: StoreApi }> {
  const db = await freshDb();
  const engine = new IngestEngine(() => Promise.resolve(db), { crcFlushMs: 1 });
  await engine.open(tree('SD', entries), () => {});
  await engine.whenIdle();
  expect(engine.report.unpairedLabels).toEqual([]);
  return { db, store: createStore(db) };
}

const byId = (views: CartView[]) => new Map(views.map((v) => [v.rom.id, v]));

/** What the cart looks like: the label as the renderer gets it (`specOf`), the shell, the source badges. */
async function look(v: CartView, store: StoreApi) {
  const l = v.label;
  return {
    id: v.rom.id,
    stem: v.rom.stem,
    shell: v.shell ?? null,
    label: !l || l.kind === 'text' ? 'text' : l.kind === 'none' ? 'none' : named(await store.getBlob(l.art)),
  };
}

/** Merge zip entries into the card the way copying `Labels/` over the card does (same path = overwrite). */
function merge(card: Record<string, Entry>, entries: { name: string; data: Uint8Array }[]) {
  const out = { ...card };
  for (const e of entries) out[e.name] = e.data;
  return out;
}

function fixture(name: string, text: string): void {
  const path = FIXTURES + name;
  if (UPDATE) {
    mkdirSync(FIXTURES, { recursive: true });
    writeFileSync(path, text);
    return;
  }
  expect(existsSync(path), `${path} is missing: run with UPDATE_FIXTURES=1`).toBe(true);
  const want = readFileSync(path);
  expect(
    sameBytes(new Uint8Array(want), enc(text)),
    `${name} differs from the exporter's output (UPDATE_FIXTURES=1 regenerates it)`,
  ).toBe(true);
}

const choice = (outline: ShellChoice['outline'], colour: string, finish: ShellChoice['finish']) => ({
  outline,
  colour,
  finish,
});

describe('Labels/ export round trip', () => {
  it('re-importing the exported zip reproduces every cart, and the fixture for slot-mini matches', async () => {
    // ---- 1. Import the card and edit it through the real store.
    const one = await ingest(CARD);
    const { store } = one;
    const put = (name: string) => store.putBlob(png(name), 'image/png');
    const crop: Crop = { zoom: 1.5, cx: 0.4, cy: 0.55 };

    // A shell edit and an uploaded label (stored bytes standing in for the bake of the upload).
    await store.setShell('SD', EMERALD, { shell: choice('auto', 'ff8800', 'glitter') });
    const emeraldSource = await put('emerald-upload-source');
    await store.setLabel('SD', `GBA/${EMERALD}`, {
      kind: 'art',
      origin: 'upload',
      original: emeraldSource,
      crop,
      art: await put('emerald-upload-baked'),
    });
    // An online label.
    const sun = await put('golden-sun-online');
    await store.setLabel('SD', 'GBA/Golden Sun', { kind: 'art', origin: 'online', original: sun, art: sun });
    // NFD on disk: the edit is keyed by the NFC key; the card's NFD-spelled line must go.
    await store.setShell('SD', PINBALL_NFC, { shell: choice('rounded', '445566', 'glitter') });
    // Reset to default where the system file has a line: export writes `auto`.
    await store.setShell('SD', 'Tetris (World) (Rev 1)', { shell: 'default' });
    // Reset to default where only the user file has a line: the line goes. And the text label.
    await store.setShell('SD', 'Dr. Mario [!]', { shell: 'default' });
    await store.setLabel('SD', 'GB/Dr. Mario [!]', { kind: 'text' });
    // An upload for a cart whose card label is spelled in another case: export reuses the card's name.
    const zeldaArt = await put('zelda-upload-baked');
    await store.setLabel('SD', `GBC/${ZELDA}`, {
      kind: 'art',
      origin: 'upload',
      original: await put('zelda-upload-source'),
      crop: { zoom: 1, cx: 0.5, cy: 0.5 },
      art: zeldaArt,
    });
    // A re-cropped imported label and a shell edit that replaces the card's line in place.
    const shantaeImported = (byId((await store.load('SD')).views).get('GBC/Shantae')!.label as LabelState & {
      kind: 'art';
    })!.original;
    await store.setLabel('SD', 'GBC/Shantae', {
      kind: 'art',
      origin: 'sd-import',
      original: shantaeImported,
      crop,
      art: await put('shantae-recropped'),
    });
    await store.setShell('SD', 'Shantae', { shell: choice('rounded', '7f00ff', 'clear') });

    const before = (await store.load('SD')).views;
    // The library covers every source of shell and label.
    expect(
      before.map((v) => [v.rom.id, v.shellSource, v.labelSource, v.label?.kind ?? '-', v.hasImportedLabel]),
    ).toEqual([
      ['GBA/Advance Wars (USA)', 'imported', 'imported', 'art', true],
      ['GBA/Golden Sun', 'imported', 'online', 'art', false],
      [`GBA/${EMERALD}`, 'edited', 'edited', 'art', false],
      ['GB/Dr. Mario [!]', 'edited', 'edited', 'text', false],
      [`GB/${PINBALL_NFC}`, 'edited', 'imported', 'art', true],
      ['GB/Tetris (World) (Rev 1)', 'edited', 'default', '-', false],
      ['GBC/Shantae', 'edited', 'edited', 'art', true],
      ['GBC/Wario Land 3', 'default', 'default', '-', false],
      [`GBC/${ZELDA}`, 'default', 'edited', 'art', true],
    ]);

    // ---- 2. Export through the real exporter (the export Worker's code runs on this thread).
    const { save, opened } = recordingSave();
    const exporter = createExporter({
      store,
      render: {
        png: () => Promise.reject(new Error('the Labels/ export renders nothing')),
      },
      createWorker: () =>
        new FakeWorker(() => Promise.reject(new Error('the Labels/ export loads no renderer'))),
      save,
      shellEdits: (l) => dbShellEdits(l, () => Promise.resolve(one.db)),
      importedLabels: (l) => dbImportedLabels(l, () => Promise.resolve(one.db)),
    });
    const report = await exporter.downloadLabels('SD', () => {});
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ name: LABELS_ZIP_NAME, state: 'closed' });
    const entries = readZip(opened[0]!.bytes());

    expect(entries.map((e) => e.name)).toEqual([
      'Labels/cart_shell.txt',
      'Labels/GBA/Advance Wars (USA).png',
      'Labels/GBA/Golden Sun.png',
      `Labels/GBA/${EMERALD}.png`,
      `Labels/GB/${PINBALL_NFD}.png`,
      'Labels/GBC/Shantae.png',
      `Labels/GBC/${ZELDA_CARD_LABEL}`,
    ]);
    expect(report.written).toBe(entries.length);
    expect(report.skipped).toEqual([]);
    // Only the non-ASCII names warning: no "the card still has a label" (Dr. Mario has no card label).
    expect(report.warnings).toEqual([expect.stringMatching(/^2 label file names have non-ASCII characters/)]);

    // Every label entry is the cart's stored art, byte for byte; nothing for App/.
    const views = byId(before);
    for (const e of entries.slice(1)) {
      const owner = before.find(
        (v) => `Labels/${v.rom.system}/${v.rom.stem}.png`.toLowerCase() === e.name.toLowerCase(),
      )!;
      const l = owner.label!;
      expect(l.kind).toBe('art');
      if (l.kind === 'art') expect(sameBytes(e.data, await store.getBlob(l.art)), e.name).toBe(true);
    }
    expect(views.size).toBe(9);

    // cart_shell.txt: untouched lines kept byte for byte (the comment and the unreadable line too), Shantae
    // replaced in place, Dr. Mario's user-only line removed, the NFD spelling replaced by the NFC key, `auto` for
    // Tetris (the system file has a line), new lines appended in platform-then-stem order.
    const shellText = dec(entries[0]!.data);
    expect(shellText).toBe(
      '# my shells\n' +
        'Advance Wars (USA) = auto 3366ff clear\n' +
        'broken line\n' +
        'Shantae = rounded 7f00ff clear\n' +
        'Wario Land 3 = auto\n' +
        `${EMERALD} = auto ff8800 glitter\n` +
        `${PINBALL_NFC} = rounded 445566 glitter\n` +
        'Tetris (World) (Rev 1) = auto\n',
    );

    // A zip entry that lands on an existing card file uses that file's exact name (no second, differently
    // spelled copy beside it on a case-sensitive file system).
    const cardPaths = Object.keys(CARD);
    for (const e of entries) {
      const same = cardPaths.filter((p) => p.toLowerCase() === e.name.toLowerCase());
      expect(
        same.every((p) => p === e.name),
        `${e.name} vs ${same.join(', ')}`,
      ).toBe(true);
    }

    // ---- 3. Merge into the card and import it again, into a fresh database (no edits carried over).
    const card2 = merge(CARD, entries);
    expect(Object.keys(card2).filter((p) => p.startsWith('Labels/')).length).toBe(
      cardPaths.filter((p) => p.startsWith('Labels/')).length + 2, // Golden Sun and Émeraude are new files
    );
    const two = await ingest(card2);
    const after = (await two.store.load('SD')).views;

    // ---- 4. Every cart looks the same.
    const want = await Promise.all(before.map((v) => look(v, store)));
    const got = await Promise.all(after.map((v) => look(v, two.store)));
    expect(got).toEqual(want);
    // And now it all comes from the card.
    for (const v of after) {
      expect(v.shellSource, v.rom.id).toBe(v.shell ? 'imported' : 'default');
      expect(v.labelSource, v.rom.id).toBe(v.label ? 'imported' : 'default');
      if (v.label) expect(v.label).toMatchObject({ kind: 'art', origin: 'sd-import' });
    }
    // Spot checks of the cases the brief names.
    const a = byId(after);
    expect(a.get('GB/Tetris (World) (Rev 1)')!.shell).toBeUndefined();
    expect(a.get('GB/Dr. Mario [!]')!.shell).toBeUndefined();
    expect(a.get('GBC/Wario Land 3')!.shell).toBeUndefined();
    expect(a.get('GBA/Golden Sun')!.shell).toEqual(choice('auto', '00ff00', 'solid'));
    expect(a.get(`GB/${PINBALL_NFC}`)!.rom.stem).toBe(PINBALL_NFD);
    expect(a.get(`GBC/${ZELDA}`)!.label).toMatchObject({ art: zeldaArt });
    // The card's user file is now the exported one.
    expect((await two.db.get('libraries', 'SD'))!.userShells).toBe(shellText);

    // ---- 5. The fixture slot-mini's own code reads (crates/cart-render/tests/export_roundtrip.rs).
    const labelsOf = (system: string) =>
      Object.keys(card2)
        .filter((p) => p.startsWith(`Labels/${system}/`))
        .map((p) => p.slice(`Labels/${system}/`.length));
    const lines = after.map((v) => {
      const file = v.rom.path.split('/').pop()!;
      const label =
        v.label?.kind === 'art'
          ? labelsOf(v.rom.system).find((n) => n.toLowerCase() === `${v.rom.stem}.png`.toLowerCase())!
          : '-';
      const shell = v.shell ? `${v.shell.outline} ${v.shell.colour} ${v.shell.finish}` : '-';
      return [v.rom.system, file, label, shell].join('\t');
    });
    const expected =
      '# Generated by web/src/export/roundtrip.test.ts (UPDATE_FIXTURES=1): the carts of the re-imported card.\n' +
      '# <system>\\t<ROM file in Roms/<system>/>\\t<label file in Labels/<system>/, or ->\\t<shell choice, or ->\n' +
      lines.join('\n') +
      '\n';
    // The shell edits as the exporter applied them (platform-then-stem order of their first cart), so the Rust test
    // can replay them through slot-mini's own `write_choice` over the card's file and compare.
    const edits = await dbShellEdits('SD', () => Promise.resolve(one.db));
    const editKeys = [...new Set(before.map((v) => v.rom.key))].filter((k) => edits.has(k));
    const editsText =
      '# Generated by web/src/export/roundtrip.test.ts (UPDATE_FIXTURES=1): the shell edits, in export order.\n' +
      '# <NFC key>\\t<choice, or default>\n' +
      editKeys
        .map((k) => {
          const e = edits.get(k)!.shell;
          return `${k}\t${e === 'default' ? 'default' : toValue(e)}\n`;
        })
        .join('');
    fixture('card_system_cart_shell.txt', SYSTEM_SHELLS);
    fixture('card_cart_shell.txt', USER_SHELLS);
    fixture('edits.txt', editsText);
    fixture('cart_shell.txt', shellText);
    fixture('expected.txt', expected);
  });
});
