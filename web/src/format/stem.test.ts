import { describe, expect, it } from 'vitest';
import {
  cartId,
  cartKey,
  classifyName,
  compareCodePoints,
  extensionOf,
  importedLabelLookup,
  labelLookup,
  stemOf,
} from './stem';

// Vectors: docs/research/03-file-formats.md §3, §7.7.
describe('stems (§7.7)', () => {
  it.each([
    ['a.b.gba', 'a.b', 'gba'],
    ['a..gba', 'a.', 'gba'],
    ['Game.GBA', 'Game', 'GBA'],
    ['foo.', 'foo', ''],
    ['.gba', '.gba', undefined],
    ['Pokemon (USA).zip', 'Pokemon (USA)', 'zip'],
    ['noext', 'noext', undefined],
  ])('%j → stem %j, extension %j', (name, stem, ext) => {
    expect(stemOf(name)).toBe(stem);
    expect(extensionOf(name)).toBe(ext);
  });

  it('accepts names with dots, brackets and Unicode', () => {
    expect(classifyName('a.b.gba', 'GBA')).toEqual({ kind: 'rom', system: 'GBA', stem: 'a.b' });
    expect(classifyName('a..gba', 'GBA')).toEqual({ kind: 'rom', system: 'GBA', stem: 'a.' });
    expect(classifyName('Game.GBA', 'GBA')).toEqual({ kind: 'rom', system: 'GBA', stem: 'Game' });
    expect(classifyName('Rhythm Tengoku (J) [!].gba', null)).toEqual({
      kind: 'rom',
      system: 'GBA',
      stem: 'Rhythm Tengoku (J) [!]',
    });
    expect(classifyName('ポケモン.gbc', null)).toEqual({ kind: 'rom', system: 'GBC', stem: 'ポケモン' });
  });

  it.each(['foo.', '.gba', '._Metroid Fusion.gba', 'notes.txt'])('rejects %j', (name) => {
    expect(classifyName(name, 'GBA').kind).not.toBe('rom');
    expect(classifyName(name, null).kind).not.toBe('rom');
  });

  it('lists archives as zipped', () => {
    expect(classifyName('Pokemon (USA).zip', 'GBA')).toEqual({ kind: 'zipped', stem: 'Pokemon (USA)' });
    expect(classifyName('Tetris.7Z', null)).toEqual({ kind: 'zipped', stem: 'Tetris' });
  });

  it('takes the platform from the folder, with slot-mini’s extensions', () => {
    expect(classifyName('x.gba', 'GB')).toEqual({ kind: 'other', romLike: true });
    expect(classifyName('x.gb', 'GBA')).toEqual({ kind: 'other', romLike: true });
    expect(classifyName('x.gbc', 'GB')).toEqual({ kind: 'rom', system: 'GB', stem: 'x' });
    expect(classifyName('x.gb', 'GBC')).toEqual({ kind: 'rom', system: 'GBC', stem: 'x' });
    expect(classifyName('x.dmg', 'GB')).toEqual({ kind: 'rom', system: 'GB', stem: 'x' });
    expect(classifyName('x.bin', 'GBA')).toEqual({ kind: 'rom', system: 'GBA', stem: 'x' });
    expect(classifyName('GBA_cache6.db', 'GBA')).toEqual({ kind: 'other', romLike: false });
  });

  it('uses the extension in a plain folder', () => {
    expect(classifyName('x.gba', null)).toMatchObject({ system: 'GBA' });
    expect(classifyName('x.gb', null)).toMatchObject({ system: 'GB' });
    expect(classifyName('x.GBC', null)).toMatchObject({ system: 'GBC' });
    expect(classifyName('x.bin', null)).toEqual({ kind: 'other', romLike: true });
  });
});

describe('keys and label pairing (§3, §7.7)', () => {
  const NFC = 'Pokémon';
  const NFD = 'Pokémon';

  it('keys by NFC stem and ids by system', () => {
    expect(cartKey(NFD)).toBe(NFC);
    expect(cartId('GBA', NFD)).toBe(`GBA/${NFC}`);
  });

  it('pairs case-insensitively with any-case .png', () => {
    expect(labelLookup('GBA', 'Pokemon Emerald')).toBe(importedLabelLookup('GBA', 'pokemon emerald.PNG'));
  });

  it('pairs per system', () => {
    expect(labelLookup('GB', 'Tetris')).toBe(importedLabelLookup('GB', 'Tetris.png'));
    expect(labelLookup('GBA', 'Tetris')).not.toBe(importedLabelLookup('GB', 'Tetris.png'));
  });

  it('does not pair NFD with NFC, as on the device', () => {
    expect(labelLookup('GBA', NFC)).not.toBe(importedLabelLookup('GBA', `${NFD}.png`));
  });

  it('lower-cases with Unicode full mapping', () => {
    expect(labelLookup('GBA', 'ÉCLAIR')).toBe(importedLabelLookup('GBA', 'éclair.png'));
  });
});

describe('compareCodePoints', () => {
  it('orders by code point, not UTF-16 unit', () => {
    // U+FF21 (BMP) < U+1F600 (astral), but the astral's high surrogate 0xD83D < 0xFF21.
    expect(compareCodePoints('Ａ', '\u{1f600}')).toBeLessThan(0);
    expect(compareCodePoints('a', 'ab')).toBeLessThan(0);
    expect(compareCodePoints('b', 'a')).toBeGreaterThan(0);
    expect(compareCodePoints('x', 'x')).toBe(0);
  });
});
