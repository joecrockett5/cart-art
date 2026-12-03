import { describe, expect, it } from 'vitest';
import type { ShellChoice } from '../types';
import {
  choiceLineValue,
  choices,
  decodeShellFile,
  iniParse,
  iniSet,
  keyOk,
  layered,
  parseChoice,
  setLine,
  shellKey,
  toValue,
} from './cartShell';

// Vectors: docs/research/03-file-formats.md §7.1–7.5, taken from slot-mini's tests or verified against slot-mini at
// 57fa101.
const BOM = '﻿';
const NFC = 'Pokémon';
const NFD = 'Pokémon';
const sorted = (m: Map<string, unknown>) => [...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const values = (m: Map<string, ShellChoice>) =>
  Object.fromEntries([...m.entries()].map(([k, v]) => [k, toValue(v)]));

describe('iniParse (§7.1)', () => {
  it.each<[string, [string, string][]]>([
    ['  Spaced Out   =   stretch  \n', [['Spaced Out', 'stretch']]],
    ['Trailing =\n', [['Trailing', '']]],
    ['= orphaned\n[section]\n# c = d\n; e = f\nno equals\n', []],
    ['Emerald = one\nEmerald = two\n', [['Emerald', 'two']]],
    ['a = b = c\n', [['a', 'b = c']]],
    ['A = 1\rB = 2\n', [['A', '1\rB = 2']]],
    [
      `${BOM}A = rounded 112233 solid\nB = notched aabbcc clear\n`,
      [
        ['B', 'notched aabbcc clear'],
        [`${BOM}A`, 'rounded 112233 solid'],
      ],
    ],
    ['\u0085A = 1\u0085\n', [['A', '1']]],
    [`A = 1${BOM}\n`, [['A', `1${BOM}`]]],
    [' A =  1 \n', [['A', '1']]],
    ['[S]\nX = rounded 112233 solid\n', [['X', 'rounded 112233 solid']]],
    ['X = rounded 112233 solid # comment\n', [['X', 'rounded 112233 solid # comment']]],
  ])('%j', (text, want) => {
    expect(sorted(iniParse(text))).toEqual(want);
  });
});

describe('parseChoice / toValue (§7.2)', () => {
  const outlines = ['auto', 'notched', 'rounded'] as const;
  const finishes = ['solid', 'clear', 'glitter'] as const;
  for (const outline of outlines)
    for (const finish of finishes)
      for (const colour of ['000000', 'ffffff', '86b9bf']) {
        it(`round-trips ${outline} ${colour} ${finish}`, () => {
          const c: ShellChoice = { outline, colour, finish };
          expect(parseChoice(toValue(c))).toEqual(c);
        });
      }

  it.each([
    ['rounded 86B9BF glitter', 'rounded 86b9bf glitter'],
    ['rounded\t112233\tsolid', 'rounded 112233 solid'],
    [' rounded 112233 solid ', 'rounded 112233 solid'],
    ['rounded 112233 solid ', 'rounded 112233 solid'],
    ['rounded  112233   solid', 'rounded 112233 solid'],
  ])('normalises %j', (input, want) => {
    expect(toValue(parseChoice(input)!)).toBe(want);
  });

  it.each([
    '',
    'auto',
    'auto 86b9bf',
    'auto 86b9bf solid extra',
    'square 86b9bf solid',
    'auto 86b9b solid',
    'auto 86b9bg solid',
    'auto 86b9bf matte',
    'Auto 86b9bf solid',
    'rounded #ffffff solid',
    'AUTO',
    'rounded ＡＡＡＡＡＡ solid',
    'rounded 112233 solid # comment',
  ])('%j is no choice', (bad) => {
    expect(parseChoice(bad)).toBeNull();
  });
});

describe('choices / layered (§7.3)', () => {
  it('keeps the lines that parse', () => {
    const got = choices('# c\nA = rounded 112233 solid\nB = nonsense\nC = auto aabbcc clear\n');
    expect(got.size).toBe(2);
    expect(got.get('A')!.outline).toBe('rounded');
    expect(got.get('C')!.finish).toBe('clear');
  });

  it('reads CRLF and upper-case hex', () => {
    expect(values(choices('A = rounded 112233 solid\r\nB = notched AABBCC clear\r\n'))).toEqual({
      A: 'rounded 112233 solid',
      B: 'notched aabbcc clear',
    });
  });

  it.each(['a = b = c\n', 'X = AUTO\n', 'X = auto\n', 'X =   Auto  \n', 'X = rounded #ffffff solid\n'])(
    '%j has no choices',
    (text) => {
      expect(choices(text).size).toBe(0);
    },
  );

  it.each(['X\t=\trounded\t112233\tsolid\n', 'X=rounded 112233 solid\n'])('%j', (text) => {
    expect(values(choices(text))).toEqual({ X: 'rounded 112233 solid' });
  });

  it('layers the labels file over the system file', () => {
    const system =
      'Both = rounded 111111 solid\nSystemOnly = notched 222222 clear\nBackToAuto = rounded 333333 glitter\n';
    const labels = 'Both = auto 444444 clear\nLabelsOnly = auto 555555 solid\nBackToAuto = auto\n';
    const got = layered(system, labels);
    expect(values(got)).toEqual({
      Both: 'auto 444444 clear',
      SystemOnly: 'notched 222222 clear',
      LabelsOnly: 'auto 555555 solid',
    });
    expect(got.has('BackToAuto')).toBe(false);
    expect(got.has('Neither')).toBe(false);
  });

  it('reads a labels-only file', () => {
    expect(values(layered('', 'Pak = auto c2332e clear\n'))).toEqual({ Pak: 'auto c2332e clear' });
  });

  it('only an exact `auto` removes a system choice', () => {
    expect(
      values(
        layered('A = rounded 111111 solid\nB = notched 222222 clear\n', 'A = auto\nB = nonsense\nC = Auto\n'),
      ),
    ).toEqual({ B: 'notched 222222 clear' });
  });

  it('keys by NFC whichever form the file uses', () => {
    const fromNfd = layered('', `${NFD} = auto e2b413 clear\n`);
    expect([...fromNfd.keys()]).toEqual([NFC]);
    expect(toValue(fromNfd.get(shellKey(NFD))!)).toBe('auto e2b413 clear');
    const fromNfc = layered('', `${NFC} = auto e2b413 clear\n`);
    expect(toValue(fromNfc.get(shellKey(NFD))!)).toBe('auto e2b413 clear');
  });

  it('resolves NFC-equal raw keys in one layer by file order (cart-art rule, §4.5)', () => {
    expect(values(choices(`${NFD} = rounded 111111 solid\n${NFC} = rounded 222222 solid\n`))).toEqual({
      [NFC]: 'rounded 222222 solid',
    });
    expect(values(layered('', `${NFC} = auto\n${NFD} = notched 333333 clear\n`))).toEqual({
      [NFC]: 'notched 333333 clear',
    });
  });
});

describe('iniSet (§7.4)', () => {
  const T = '# keep me\n\nA = 1\nB = 2\nA = 3\nnot an entry\n';
  it.each<[string, string, string | null, string]>([
    [T, 'A', '9', '# keep me\n\nA = 9\nB = 2\nnot an entry\n'],
    [T, 'C', '4', '# keep me\n\nA = 1\nB = 2\nA = 3\nnot an entry\nC = 4\n'],
    [T, 'A', null, '# keep me\n\nB = 2\nnot an entry\n'],
    ['A = 1\r', 'A', '2', 'A = 2\n'],
    ['A = 1\rB = 2\n', 'B', '3', 'A = 1\rB = 2\nB = 3\n'],
    ['X = 1\n\n\n', 'A', '2', 'X = 1\n\n\nA = 2\n'],
    ['X = 1', 'A', '', 'X = 1\nA = \n'],
    ['X = 1', `A${BOM}`, 'v', `X = 1\nA${BOM} = v\n`],
    ['', 'A', null, ''],
  ])('iniSet(%j, %j, %j)', (text, key, value, want) => {
    expect(iniSet(text, key, value)).toBe(want);
  });

  it.each<[string, string | null]>([
    [' Tetris', 'x'],
    ['Tetris ', 'x'],
    ['Cheats = On', 'x'],
    ['#1 Racer', 'x'],
    [';Notes', 'x'],
    ['[Section]', 'x'],
    ['', 'x'],
    ['[Hack] Game', 'x'],
    ['a=b', 'x'],
    [' A', null],
    ['A', 'x\ny'],
    ['A', ' v'],
  ])('refuses %j = %j', (key, value) => {
    expect(() => iniSet('', key, value)).toThrow(RangeError);
  });

  it.each([
    'Emerald',
    'Pokemon - Emerald Version (USA, Europe)',
    'Mario & Luigi',
    'Rhythm Tengoku (J) [!]',
    'F-Zero: Maximum Velocity',
    "Yoshi's Island",
    '50%',
    'Dr. Mario',
  ])('keyOk(%j)', (stem) => {
    expect(keyOk(stem)).toBe(true);
  });

  it.each(['Game ', ' Game', '#Game', ';Game', '[Hack] Game', 'a=b', ''])('!keyOk(%j)', (stem) => {
    expect(keyOk(stem)).toBe(false);
  });
});

describe('setLine (§7.5)', () => {
  it.each<[string, string, string | null, string]>([
    ['# keep\r\nA = 1\r\nB = 2', 'A', 'rounded 112233 solid', '# keep\nA = rounded 112233 solid\nB = 2\n'],
    [`${NFD} = rounded 111111 solid\n${NFC} = notched 222222 clear\n`, NFD, 'auto', `${NFC} = auto\n`],
    ['', 'New', 'auto', 'New = auto\n'],
    ['', 'New', null, ''],
    ['A = 1', 'B', '2', 'A = 1\nB = 2\n'],
    [`${BOM}A = 1\n`, 'A', '2', `${BOM}A = 1\nA = 2\n`],
    ['X = 1', `Game${BOM}`, 'auto', `X = 1\nGame${BOM} = auto\n`],
  ])('setLine(%j, %j, %j)', (text, stem, value, want) => {
    expect(setLine(text, stem, value)).toBe(want);
  });

  it.each(['Game ', '#Game', 'a=b', '[Hack] Game'])('throws for %j', (stem) => {
    expect(() => setLine('', stem, 'auto')).toThrow(RangeError);
  });

  it('replaces an NFD line rather than doubling it', () => {
    const out = setLine(`${NFD} = auto 112233 solid\n`, NFC, 'rounded ec94b4 solid');
    expect(out).toBe(`${NFC} = rounded ec94b4 solid\n`);
  });

  describe('reset rule (§4.8, tests/cart_shell.rs:259-285)', () => {
    it('writes `auto` when the system file has a choice, and the layered result lacks the key', () => {
      const system = 'Kirby = auto 112233 solid\n';
      const value = choiceLineValue(choices(system), 'Kirby');
      expect(value).toBe('auto');
      const user = setLine('Kirby = rounded ec94b4 solid\n', 'Kirby', value);
      expect(user).toBe('Kirby = auto\n');
      expect(layered(system, user).has('Kirby')).toBe(false);
    });

    it('removes the line when the system file has none', () => {
      const value = choiceLineValue(choices(''), 'Kirby');
      expect(value).toBeNull();
      expect(setLine('Kirby = rounded ec94b4 solid\n', 'Kirby', value)).toBe('');
    });

    it('writes the choice when there is one', () => {
      const c: ShellChoice = { outline: 'rounded', colour: 'ec94b4', finish: 'glitter' };
      expect(choiceLineValue(new Map(), 'Kirby', c)).toBe('rounded ec94b4 glitter');
    });

    it('matches the system file by NFC key', () => {
      expect(choiceLineValue(choices(`${NFD} = auto 112233 solid\n`), NFC)).toBe('auto');
    });
  });
});

describe('decodeShellFile (§4.2)', () => {
  it('keeps a BOM as a character', () => {
    expect(decodeShellFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe(`${BOM}A`);
  });
  it('refuses invalid UTF-8', () => {
    expect(decodeShellFile(new Uint8Array([0x41, 0xff, 0x0a]))).toBeNull();
  });
});
