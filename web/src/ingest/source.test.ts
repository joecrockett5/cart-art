import { describe, expect, it } from 'vitest';
import { entryOf } from '../test/fs';
import { DROPPED_ROOT, dirFromEntries, dirFromEntry, dirFromListing } from './source';
import type { SourceDir } from './source';

/** Every file path under `dir`, and every folder path, read the way the scan reads them. */
async function walk(dir: SourceDir): Promise<{ dirs: string[]; files: string[] }> {
  const { dirs, files } = await dir.list();
  const out = { dirs: dirs.map((d) => d.path), files: files.map((f) => f.path) };
  for (const d of dirs) {
    const sub = await walk(d);
    out.dirs.push(...sub.dirs);
    out.files.push(...sub.files);
  }
  return out;
}

describe('dropped folders', () => {
  it('dirFromEntry reads every batch of a folder and gives paths from the root', async () => {
    const dir = dirFromEntry(
      entryOf('SD', {
        'a.gba': 'a',
        'b.gba': 'b',
        'c.gba': 'c',
        'd.gba': 'd',
        'e.gba': 'e',
        'Roms/GBA/x.gba': 'x',
      }),
    );
    const { dirs, files } = await walk(dir);
    expect(dirs).toEqual(['SD/Roms', 'SD/Roms/GBA']);
    expect(files.sort()).toEqual([
      'SD/Roms/GBA/x.gba',
      'SD/a.gba',
      'SD/b.gba',
      'SD/c.gba',
      'SD/d.gba',
      'SD/e.gba',
    ]);
    const top = await dir.list();
    expect(await (await top.files.find((f) => f.name === 'c.gba')!.file()).text()).toBe('c');
  });

  it('an unreadable folder fails only when it is listed', async () => {
    const dir = dirFromEntry(entryOf('SD', { 'Roms/GB/t.gb': 't' }, new Set(['.Trashes'])));
    const { dirs } = await dir.list();
    const trash = dirs.find((d) => d.name === '.Trashes')!;
    await expect(trash.list()).rejects.toThrow('denied');
    const roms = dirs.find((d) => d.name === 'Roms')!;
    expect((await walk(roms)).files).toEqual(['SD/Roms/GB/t.gb']);
  });

  it('several dropped items are one folder', async () => {
    const card = entryOf('SD', { 'Roms/GBA/x.gba': 'x' });
    const roms = (await new Promise<FileSystemEntry[]>((ok) => card.createReader().readEntries(ok)))[0]!;
    const { dirs, files } = await walk(dirFromEntries([roms]));
    expect(dirs).toEqual([`${DROPPED_ROOT}/Roms`, `${DROPPED_ROOT}/Roms/GBA`]);
    expect(files).toEqual([`${DROPPED_ROOT}/Roms/GBA/x.gba`]);
  });

  it('dirFromListing keeps empty folders and the files listed', async () => {
    const dir = dirFromListing({
      kind: 'listing',
      root: 'SD',
      dirs: ['SD', 'SD/Labels', 'SD/Labels/GBA', 'SD/Roms'],
      files: [{ path: 'SD/Roms/x.gba', file: new File(['x'], 'x.gba') }],
    });
    expect(dir.name).toBe('SD');
    expect(await walk(dir)).toEqual({
      dirs: ['SD/Labels', 'SD/Roms', 'SD/Labels/GBA'],
      files: ['SD/Roms/x.gba'],
    });
  });
});
