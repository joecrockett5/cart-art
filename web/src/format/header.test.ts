import { describe, expect, it } from 'vitest';
import { gbaHeaderRom, gbHeaderRom, makeGbaRom, makeGbRom } from '../test/roms';
import {
  gbaHeaderClean,
  gbaTitleCode,
  gbClass,
  gbHeaderChecksumOk,
  headerDisplay,
  parseGbHeader,
  textFromBytes,
} from './header';

// Vectors: docs/research/03-file-formats.md §2.4, §7.6 (slot-mini's tests, or verified against slot-mini).
const ascii = (s: string) => new TextEncoder().encode(s);

describe('GBA text_from_bytes (§7.6)', () => {
  it.each<[string, Uint8Array, string | null]>([
    ['full', ascii('POKEMON EMER'), 'POKEMON EMER'],
    ['NUL-terminated', ascii('ADVANCEWARS\0'), 'ADVANCEWARS'],
    ['space padding', ascii('KIRBY      \0'), 'KIRBY'],
    ['12 zeros', new Uint8Array(12), null],
    ['12 x 0xFF (strict UTF-8)', new Uint8Array(12).fill(0xff), null],
  ])('%s', (_, bytes, want) => {
    expect(textFromBytes(bytes)).toBe(want);
  });
});

describe('GBA title and code (§2.1, §2.4)', () => {
  it.each(['BPEE', 'AXVE', 'KYGE', 'KYGJ', 'RZWJ', 'RZWE', 'MSKE', 'ZZZZ', 'U3IP', 'bpee'])(
    'code %s',
    (code) => {
      expect(gbaTitleCode(gbaHeaderRom('', code))).toEqual({ title: '', code });
    },
  );

  it('reads an empty code as ""', () => {
    expect(gbaTitleCode(gbaHeaderRom('TITLE', ''))).toEqual({ title: 'TITLE', code: '' });
  });

  it('gives nothing for a file shorter than 0xB0 (16-byte file)', () => {
    expect(gbaTitleCode(new Uint8Array(16))).toBeNull();
    expect(gbaTitleCode(gbaHeaderRom('X', 'BPEE', 0xaf))).toBeNull();
    expect(headerDisplay('GBA', new Uint8Array(16), 16)).toMatchObject({ title: '', gameCode: '' });
  });

  it('drops a title that is not text', () => {
    expect(gbaTitleCode(gbaHeaderRom(new Uint8Array(12).fill(0xff), 'AXVE'))).toEqual({
      title: '',
      code: 'AXVE',
    });
  });

  it('header_clean: warns, never rejects', () => {
    const good = makeGbaRom({ title: 'POKEMON EMER', gameCode: 'BPEE' });
    expect(gbaHeaderClean(good, good.length)).toBe(true);
    expect(headerDisplay('GBA', good.subarray(0, 0x150), good.length)).toEqual({
      title: 'POKEMON EMER',
      gameCode: 'BPEE',
    });
    const bare = gbaHeaderRom('', 'BPEE');
    expect(gbaHeaderClean(bare, bare.length)).toBe(false);
    const d = headerDisplay('GBA', bare, bare.length);
    expect(d.gameCode).toBe('BPEE');
    expect(d.headerWarning).toMatch(/header/);
    expect(gbaHeaderClean(good, 16 * 1024 * 1024 + 1)).toBe(false);
    expect(headerDisplay('GBA', good, 32 * 1024 * 1024).headerWarning).toMatch(/16 MiB/);
  });
});

describe('GB Header::parse (§2.2, §7.6)', () => {
  it('needs 0x150 bytes', () => {
    expect(parseGbHeader(new Uint8Array(0x14f))).toBeNull();
  });

  it('reads the manufacturer code and the destination', () => {
    expect(parseGbHeader(gbHeaderRom('POKEMON_GLD', 'AAUE', 0x80, 0x01))).toEqual({
      title: 'POKEMON_GLD',
      code: 'AAUE',
      cgb: 0x80,
      japan: false,
    });
    expect(parseGbHeader(gbHeaderRom('POKEMON RED', '', 0x00, 0x00))).toMatchObject({
      japan: true,
      code: '',
    });
  });

  it('cuts long titles at 11 bytes, and their tail is not a code', () => {
    expect(parseGbHeader(gbHeaderRom('POKEMON YELLOW', '', 0x80, 0x01))).toMatchObject({
      title: 'POKEMON YEL',
      code: '',
    });
  });

  it.each<[string, Uint8Array, string, string, number | undefined, string]>([
    ['TETRIS 00', gbHeaderRom('TETRIS', '', 0x00, 0x01), 'TETRIS', '', 0x00, 'Original'],
    ['ZELDA 80', gbHeaderRom('ZELDA', '', 0x80, 0x01), 'ZELDA', '', 0x80, 'DualMode'],
    ['flag C0', gbHeaderRom('', '', 0xc0, 0x01), '', '', 0xc0, 'ColourOnly'],
    [
      'PM_CRYSTAL BYTE C0',
      gbHeaderRom('PM_CRYSTAL', 'BYTE', 0xc0, 0x01),
      'PM_CRYSTAL',
      'BYTE',
      0xc0,
      'ColourOnly',
    ],
    ['AAUJ 80', gbHeaderRom('', 'AAUJ', 0x80, 0x00), '', 'AAUJ', 0x80, 'DualMode'],
    ['VPHJ 80', gbHeaderRom('', 'VPHJ', 0x80, 0x01), '', 'VPHJ', 0x80, 'DualMode'],
    ['0x144 bytes, C0 (no header)', gbHeaderRom('', '', 0xc0, 0, 0x144), '', '', 0xc0, 'ColourOnly'],
    ['0x143 bytes (no flag)', gbHeaderRom('', '', 0xc0, 0, 0x143), '', '', undefined, 'Original'],
    ['flag 0x42', gbHeaderRom('', '', 0x42, 0x01), '', '', 0x42, 'Original'],
    ['flag 0x40', gbHeaderRom('', '', 0x40, 0x01), '', '', 0x40, 'Original'],
  ])('%s', (_, bytes, title, code, flag, cls) => {
    const d = headerDisplay('GB', bytes, bytes.length);
    expect(d.title).toBe(title);
    expect(d.gameCode).toBe(code);
    expect(d.cgbFlag).toBe(flag);
    expect(gbClass(d.cgbFlag)).toBe(cls);
  });

  it('warns on a bad header checksum, never rejects', () => {
    const rom = makeGbRom({ title: 'TETRIS', cgbFlag: 0x80 });
    expect(gbHeaderChecksumOk(rom)).toBe(true);
    expect(headerDisplay('GBC', rom.subarray(0, 0x150), rom.length)).toEqual({
      title: 'TETRIS',
      gameCode: '',
      cgbFlag: 0x80,
    });
    const bad = rom.slice(0, 0x150);
    bad[0x14d] = bad[0x14d]! ^ 0xff;
    expect(headerDisplay('GB', bad, bad.length).headerWarning).toMatch(/checksum/);
    expect(headerDisplay('GB', new Uint8Array(0x100), 0x100).headerWarning).toMatch(/too short/);
  });
});
