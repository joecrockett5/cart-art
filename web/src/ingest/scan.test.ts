import { describe, expect, it } from 'vitest';
import { compareCodePoints } from '../format/stem';
import { entryOf, tree } from '../test/fs';
import { makeGbaRom, makeGbRom } from '../test/roms';
import { listForScan, scan } from './scan';
import { LOOSE_FILES_ROOT, dirFromEntry, dirFromFiles, dirFromListing } from './source';

const gba = makeGbaRom();
const gb = makeGbRom();

const ids = (r: Awaited<ReturnType<typeof scan>>) => r.roms.map((x) => x.id);
const paths = (r: Awaited<ReturnType<typeof scan>>) => r.roms.map((x) => x.path);

describe('layout detection', () => {
  it('Onion: Roms/<SYS>/ plus one level of subfolders, skipping Imgs/Images/media', async () => {
    const r = await scan(
      tree('SDCARD', {
        'Roms/GBA/Pokemon Emerald.gba': gba,
        'Roms/GBA/Hacks/Emerald Hack.gba': gba,
        'Roms/GBA/Hacks/Deeper/Too Deep.gba': gba,
        'Roms/GBA/Imgs/Pokemon Emerald.gba': gba,
        'Roms/GBA/Images/x.gba': gba,
        'Roms/GBA/media/y.gba': gba,
        'Roms/GBA/GBA_cache6.db': 'cache',
        'Roms/GB/Tetris.gb': gb,
        'Roms/GBC/Zelda.gbc': gb,
        'Roms/NES/Mario.nes': 'x',
        'BIOS/gba_bios.bin': 'x',
      }),
    );
    expect(r.root).toBe('SDCARD');
    expect(r.layout).toBe('onion');
    expect(ids(r)).toEqual(['GB/Tetris', 'GBA/Emerald Hack', 'GBA/Pokemon Emerald', 'GBC/Zelda']);
    expect(paths(r)).toEqual([
      'SDCARD/Roms/GB/Tetris.gb',
      'SDCARD/Roms/GBA/Hacks/Emerald Hack.gba',
      'SDCARD/Roms/GBA/Pokemon Emerald.gba',
      'SDCARD/Roms/GBC/Zelda.gbc',
    ]);
    expect(r.skipped).toEqual([]);
    expect(r.labels).toEqual([]);
  });

  it('Onion: platform folders and Roms/ match case-insensitively; GB folders accept .gb/.gbc/.dmg/.bin', async () => {
    const r = await scan(
      tree('sd', {
        'roms/gba/A.GBA': gba,
        'ROMS/Gbc/B.gb': gb,
        'ROMS/Gbc/C.DMG': gb,
        'ROMS/Gbc/D.bin': gb,
        'ROMS/Gbc/E.gba': gba,
      }),
    );
    expect(r.layout).toBe('onion');
    // Sorted by path: 'ROMS' sorts before 'roms'.
    expect(ids(r)).toEqual(['GBC/B', 'GBC/C', 'GBC/D', 'GBA/A']);
    // A .gba in a GBC folder is not a GBC ROM: reported, not guessed.
    expect(r.skipped).toEqual([{ path: 'sd/ROMS/Gbc/E.gba', reason: 'unknown-extension' }]);
  });

  it('slot: Games/<SYS>/ is flat and GBAV is skipped (reported)', async () => {
    const r = await scan(
      tree('SLOT', {
        'Games/GBA/Metroid.gba': gba,
        'Games/GBA/sub/Nested.gba': gba,
        'Games/GB/Tetris.gb': gb,
        'Games/GBAV/Shrek.gba': gba,
        'Games/GBAV/.DS_Store': 'x',
      }),
    );
    expect(r.layout).toBe('slot');
    expect(ids(r)).toEqual(['GB/Tetris', 'GBA/Metroid']);
    expect(r.skipped).toEqual([{ path: 'SLOT/Games/GBAV/Shrek.gba', reason: 'unsupported-system' }]);
  });

  it('opening Roms/ itself is still Onion; opening Games/ (with GBAV) is slot', async () => {
    const onion = await scan(tree('Roms', { 'GBA/A.gba': gba, 'GBA/Sub/B.gba': gba }));
    expect(onion.layout).toBe('onion');
    expect(ids(onion)).toEqual(['GBA/A', 'GBA/B']);
    const slot = await scan(tree('Games', { 'GBA/A.gba': gba, 'GBA/Sub/B.gba': gba, 'GBAV/v.gba': gba }));
    expect(slot.layout).toBe('slot');
    expect(ids(slot)).toEqual(['GBA/A']);
    // Labels/ sits beside them on the card, so the UI says it wasn't read; a folder of platform folders doesn't.
    expect(onion.romsFolder).toBe(true);
    expect(slot.romsFolder).toBe(true);
    expect((await scan(tree('roms', { 'GB/T.gb': gb }))).romsFolder).toBe(true);
    expect((await scan(tree('My ROMs', { 'GB/T.gb': gb }))).romsFolder).toBeUndefined();
    expect((await scan(tree('SD', { 'Roms/GB/T.gb': gb }))).romsFolder).toBeUndefined();
  });

  it('plain folder: recursive, platform by extension (.bin/.dmg are not guessed)', async () => {
    const r = await scan(
      tree('My ROMs', {
        'Pokemon Red.gb': gb,
        'Pokemon Crystal.GBC': gb,
        'nested/deeper/Metroid Fusion.gba': gba,
        'unknown.bin': gba,
        'old.dmg': gb,
        'notes.txt': 'hello',
        '.hidden/Secret.gba': gba,
      }),
    );
    expect(r.layout).toBe('plain');
    expect(ids(r)).toEqual(['GBC/Pokemon Crystal', 'GB/Pokemon Red', 'GBA/Metroid Fusion']);
    expect(r.skipped).toEqual([
      { path: 'My ROMs/old.dmg', reason: 'unknown-extension' },
      { path: 'My ROMs/unknown.bin', reason: 'unknown-extension' },
    ]);
  });

  it('loose files (no webkitRelativePath) form a plain library', async () => {
    const f = new File([gba as BlobPart], 'Loose.gba');
    const r = await scan(dirFromFiles([f]));
    expect(r.root).toBe(LOOSE_FILES_ROOT);
    expect(r.layout).toBe('plain');
    expect(paths(r)).toEqual([`${LOOSE_FILES_ROOT}/Loose.gba`]);
  });
});

describe('file rules', () => {
  it('zip and 7z are skipped as zipped; dotfiles and ._ files are ignored', async () => {
    const r = await scan(
      tree('sd', {
        'Roms/GBA/Game.zip': 'PK',
        'Roms/GBA/Other.7Z': '7z',
        'Roms/GBA/Real.gba': gba,
        'Roms/GBA/._Real.gba': 'appledouble',
        'Roms/GBA/.Real.gba': gba,
        'Roms/GBA/.trash/Old.gba': gba,
      }),
    );
    expect(ids(r)).toEqual(['GBA/Real']);
    expect(r.skipped).toEqual([
      { path: 'sd/Roms/GBA/Game.zip', reason: 'zipped' },
      { path: 'sd/Roms/GBA/Other.7Z', reason: 'zipped' },
    ]);
  });

  it('duplicates by id (same NFC stem in one system) keep the first in path order', async () => {
    const nfc = 'Pokémon';
    const nfd = 'Pokémon';
    const r = await scan(
      tree('sd', {
        'Roms/GBA/Game.gba': gba,
        'Roms/GBA/Game.bin': gba,
        'Roms/GBA/Sub/Game.gba': gba,
        [`Roms/GBA/${nfd}.gba`]: gba,
        [`Roms/GBA/${nfc}.gba`]: gba,
        // Same stem in another system is a different cart.
        'Roms/GB/Game.gb': gb,
      }),
    );
    expect(ids(r)).toEqual(['GB/Game', 'GBA/Game', `GBA/${nfc}`]);
    // Code-point order: 'e' (U+0065) sorts before 'é' (U+00E9), so the NFD file comes first and wins.
    expect(r.roms.find((x) => x.id === `GBA/${nfc}`)!.stem).toBe(nfd);
    expect(r.skipped).toEqual([
      { path: 'sd/Roms/GBA/Game.gba', reason: 'duplicate' },
      { path: `sd/Roms/GBA/${nfc}.gba`, reason: 'duplicate' },
      { path: 'sd/Roms/GBA/Sub/Game.gba', reason: 'duplicate' },
    ]);
  });

  it('stems keep Unicode, brackets and inner dots exactly', async () => {
    const names = [
      'Pokémon - Émeraude (France) [b].gba',
      'Mr. Driller 2 (USA).gba',
      'ポケットモンスター ルビー.gba',
      '  spaced  .gba',
      'v1.0.1.gba',
      'Game 😀.gba',
    ];
    const r = await scan(tree('sd', Object.fromEntries(names.map((n) => [`Roms/GBA/${n}`, gba]))));
    expect(r.roms.map((x) => x.stem).sort()).toEqual(names.map((n) => n.slice(0, -4)).sort());
    // Results are sorted by code points (the emoji is astral: UTF-16 order would differ only for surrogates).
    expect(paths(r)).toEqual([...paths(r)].sort(compareCodePoints));
  });

  it('results are deterministic whatever the listing order', async () => {
    const entries = { 'b.gba': gba, 'a.gba': gba, 'C.gba': gba, 'a.gb': gb };
    const one = await scan(tree('x', entries));
    const two = await scan(tree('x', Object.fromEntries(Object.entries(entries).reverse())));
    expect(paths(one)).toEqual(paths(two));
    expect(paths(one)).toEqual(['x/C.gba', 'x/a.gb', 'x/a.gba', 'x/b.gba']);
  });
});

describe('SD card files', () => {
  it('finds Labels/<SYS>/*.png and both shell files, case-insensitively', async () => {
    const r = await scan(
      tree('SD', {
        'Roms/GBA/A.gba': gba,
        'labels/gba/A.PNG': 'png',
        'labels/gba/.hidden.png': 'png',
        'labels/gba/notes.txt': 'x',
        'labels/GB/B.png': 'png',
        'labels/NES/C.png': 'png',
        'labels/Cart_Shell.txt': 'A = rounded ff0000 solid\n',
        'app/Slot-Mini/DATA/cart_shell.TXT': 'A = notched 00ff00 clear\n',
      }),
    );
    expect(r.labels.map((l) => [l.system, l.name, l.path])).toEqual([
      ['GB', 'B.png', 'SD/labels/GB/B.png'],
      ['GBA', 'A.PNG', 'SD/labels/gba/A.PNG'],
    ]);
    expect(r.userShells?.path).toBe('SD/labels/Cart_Shell.txt');
    expect(r.systemShells?.path).toBe('SD/app/Slot-Mini/DATA/cart_shell.TXT');
  });

  it('plain folders never treat Labels/ or App/ as ROMs', async () => {
    const r = await scan(tree('SD', { 'Labels/GBA/A.png': 'png', 'App/x.gba': gba, 'A.gba': gba }));
    expect(r.layout).toBe('plain');
    expect(ids(r)).toEqual(['GBA/A']);
    expect(r.labels).toHaveLength(1);
  });
});

describe('listForScan (a dropped folder, DECISIONS D17)', () => {
  const card = {
    'Roms/GBA/Pokemon Emerald.gba': gba,
    'Roms/GBA/Imgs/Pokemon Emerald.png': 'png',
    'Roms/GB/Tetris.gb': gb,
    'Labels/GBA/Pokemon Emerald.png': 'png',
    'Labels/cart_shell.txt': 'x',
    'App/slot-mini/data/cart_shell.txt': 'y',
    'App/other/big.bin': 'z',
    'BIOS/gba_bios.bin': 'b',
  };
  const shape = (r: Awaited<ReturnType<typeof scan>>) => ({
    root: r.root,
    layout: r.layout,
    roms: paths(r),
    skipped: r.skipped,
    labels: r.labels.map((l) => l.path),
    userShells: r.userShells?.path,
    systemShells: r.systemShells?.path,
  });

  it('lists what the scan reads, so the Worker scans the same card', async () => {
    const listing = await listForScan(dirFromEntry(entryOf('SDCARD', card)));
    expect(listing.root).toBe('SDCARD');
    expect(shape(await scan(dirFromListing(listing)))).toEqual(shape(await scan(tree('SDCARD', card))));
    // Only what the scan asked for: not the BIOS, nor other apps' data.
    expect(listing.files.map((f) => f.path).sort()).toEqual([
      'SDCARD/App/slot-mini/data/cart_shell.txt',
      'SDCARD/Labels/GBA/Pokemon Emerald.png',
      'SDCARD/Labels/cart_shell.txt',
      'SDCARD/Roms/GB/Tetris.gb',
      'SDCARD/Roms/GBA/Pokemon Emerald.gba',
    ]);
    expect(await listing.files.find((f) => f.path.endsWith('Tetris.gb'))!.file.arrayBuffer()).toEqual(
      gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.byteLength),
    );
  });

  it('folders the browser can’t read (macOS’s hidden ones) don’t stop it', async () => {
    const hidden = new Set(['.Spotlight-V100', '.Trashes', '.fseventsd']);
    const listing = await listForScan(dirFromEntry(entryOf('SDCARD', card, hidden)));
    expect(paths(await scan(dirFromListing(listing)))).toEqual([
      'SDCARD/Roms/GB/Tetris.gb',
      'SDCARD/Roms/GBA/Pokemon Emerald.gba',
    ]);
  });
});
