// Filter and sort, the replace-confirmation rule, shell edits, the palette order and the art-host helpers.

import { describe, expect, it } from 'vitest';
import type { HeaderFacts } from '../render/api';
import type { CartSource, CartView, LabelState, System } from '../types';
import { normaliseHost } from './artText';
import { DEFAULT_FILTER, cartSource, fold, visibleViews } from './filter';
import { needsReplaceConfirm, sharedWith, shellEditFor } from './labels';
import { ARRANGED_PRESETS, arranged, parseHex } from './palette';

function view(
  system: System,
  stem: string,
  o: { shellSource?: CartSource; labelSource?: CartSource; title?: string; code?: string } = {},
): CartView {
  const key = stem.normalize('NFC');
  return {
    rom: {
      id: `${system}/${key}`,
      system,
      stem,
      key,
      path: `Roms/${system}/${stem}`,
      size: 0,
      lastModified: 0,
      header: new Uint8Array(0),
      title: o.title ?? '',
      gameCode: o.code ?? '',
    },
    label: undefined,
    shellSource: o.shellSource ?? 'default',
    labelSource: o.labelSource ?? 'default',
    shellEditable: true,
    hasImportedLabel: false,
  };
}

const views = [
  view('GBC', 'Zelda DX', { title: 'ZELDA' }),
  view('GB', 'Tetris', { labelSource: 'imported' }),
  view('GBA', 'Pokémon Saphir', { code: 'AXPF', shellSource: 'edited' }),
  view('GBA', 'advance wars 2', { labelSource: 'online' }),
  view('GBA', 'Advance Wars 10'),
  view('GB', 'Pokémon Red'),
];
const stems = (vs: CartView[]) => vs.map((v) => `${v.rom.system}:${v.rom.stem}`);

describe('filter and sort', () => {
  it('folds case and accents', () => {
    expect(fold('Pokémon')).toBe('pokemon');
    expect(fold('Pokémon')).toBe('pokemon');
  });

  it('sorts by system then name (natural, case-insensitive) by default', () => {
    expect(stems(visibleViews(views, DEFAULT_FILTER))).toEqual([
      'GBA:advance wars 2',
      'GBA:Advance Wars 10',
      'GBA:Pokémon Saphir',
      'GB:Pokémon Red',
      'GB:Tetris',
      'GBC:Zelda DX',
    ]);
  });

  it('sorts by name and by source', () => {
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, sort: 'name' })).slice(0, 3)).toEqual([
      'GBA:advance wars 2',
      'GBA:Advance Wars 10',
      'GB:Pokémon Red',
    ]);
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, sort: 'source' })).slice(0, 3)).toEqual([
      'GBA:Pokémon Saphir',
      'GBA:advance wars 2',
      'GB:Tetris',
    ]);
  });

  it('filters by system and by text over stem, title and game code', () => {
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, systems: new Set(['GB']) }))).toEqual([
      'GB:Pokémon Red',
      'GB:Tetris',
    ]);
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, text: 'pokemon' }))).toHaveLength(2);
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, text: 'axpf' }))).toEqual(['GBA:Pokémon Saphir']);
    expect(stems(visibleViews(views, { ...DEFAULT_FILTER, text: ' zelda ' }))).toEqual(['GBC:Zelda DX']);
    expect(
      visibleViews(views, { ...DEFAULT_FILTER, text: 'pokemon', systems: new Set(['GBC']) }),
    ).toHaveLength(0);
  });

  it('shows one source badge: edited > online > imported > default', () => {
    expect(cartSource({ shellSource: 'imported', labelSource: 'edited' })).toBe('edited');
    expect(cartSource({ shellSource: 'imported', labelSource: 'online' })).toBe('online');
    expect(cartSource({ shellSource: 'default', labelSource: 'imported' })).toBe('imported');
    expect(cartSource({ shellSource: 'default', labelSource: 'default' })).toBe('default');
  });
});

describe('replace confirmation', () => {
  const art = (origin: 'sd-import' | 'upload' | 'online'): LabelState => ({
    kind: 'art',
    origin,
    original: 'o',
    art: 'a',
  });
  it('asks before replacing an SD card label or the user’s own image', () => {
    expect(needsReplaceConfirm(art('sd-import'))).toBe(true);
    expect(needsReplaceConfirm(art('upload'))).toBe(true);
  });
  it('does not ask for an online, text, cleared or missing label', () => {
    expect(needsReplaceConfirm(art('online'))).toBe(false);
    expect(needsReplaceConfirm({ kind: 'text' })).toBe(false);
    expect(needsReplaceConfirm({ kind: 'none' })).toBe(false);
    expect(needsReplaceConfirm(undefined)).toBe(false);
  });
});

describe('shell edits', () => {
  const facts: HeaderFacts = {
    defaultShell: { outline: 'notched', colour: '9a978f', finish: 'solid' },
    autoShape: 'notched',
  };
  const gb = view('GB', 'Tetris');
  const gba = view('GBA', 'Golden Sun');

  it('a preset sets colour and finish and keeps the shape', () => {
    const rounded = {
      ...gb,
      shell: { outline: 'rounded' as const, colour: '111111', finish: 'solid' as const },
    };
    expect(shellEditFor({ type: 'preset', colour: 'c0282c', finish: 'glitter' }, rounded, facts)).toEqual({
      shell: { outline: 'rounded', colour: 'c0282c', finish: 'glitter' },
    });
  });

  it('a custom colour changes only the colour; finish only the finish', () => {
    expect(shellEditFor({ type: 'colour', colour: '123456' }, gb, facts)).toEqual({
      shell: { outline: 'auto', colour: '123456', finish: 'solid' },
    });
    expect(shellEditFor({ type: 'finish', finish: 'clear' }, gb, facts)).toEqual({
      shell: { outline: 'auto', colour: '9a978f', finish: 'clear' },
    });
  });

  it('GBA carts have no shape', () => {
    expect(shellEditFor({ type: 'outline', outline: 'rounded' }, gba, facts)).toBeNull();
    const odd = {
      ...gba,
      shell: { outline: 'notched' as const, colour: '111111', finish: 'solid' as const },
    };
    expect(shellEditFor({ type: 'colour', colour: '222222' }, odd, facts)).toEqual({
      shell: { outline: 'auto', colour: '222222', finish: 'solid' },
    });
  });

  it('Automatic keeps a non-auto shape, otherwise goes back to the default', () => {
    const rounded = {
      ...gb,
      shell: { outline: 'rounded' as const, colour: '111111', finish: 'clear' as const },
    };
    expect(shellEditFor({ type: 'automatic' }, rounded, facts)).toEqual({
      shell: { outline: 'rounded', colour: '9a978f', finish: 'solid' },
    });
    expect(shellEditFor({ type: 'automatic' }, gb, facts)).toEqual({ shell: 'default' });
    expect(shellEditFor({ type: 'default' }, rounded, facts)).toEqual({ shell: 'default' });
  });

  it('carts sharing a key share a shell line (D13)', () => {
    const all = [view('GB', 'Tetris'), view('GBC', 'Tetris'), view('GBA', 'Other')];
    expect(sharedWith(all[0]!, all).map((v) => v.rom.id)).toEqual(['GBC/Tetris']);
  });
});

describe('palette', () => {
  it("is slot's 25 presets: neutrals light to dark, then colours by hue", () => {
    const { neutrals, colours } = arranged();
    expect(neutrals.map((p) => p.name)).toEqual([
      'Made in Wario white',
      'Boktai clear',
      'Advance Video grey',
      'Pokémon Silver',
      'Game Boy grey',
      'Game Boy Color clear',
      'WarioWare smoke',
      'Advance charcoal',
      'Game Boy black',
    ]);
    expect(colours.map((p) => p.name)).toEqual([
      'Pokémon Red',
      'Pokémon Ruby',
      'Drill Dozer red',
      'Pokémon FireRed',
      'Chee-Chai Alien orange',
      'Pokémon Yellow',
      'Pokémon Gold',
      'Pinball yellow',
      'Pokémon LeafGreen',
      'Pokémon Emerald',
      'Yoshi green',
      'Pokémon Crystal',
      'Command Master turquoise',
      'Pokémon Sapphire',
      'Pokémon Blue',
      'Kirby pink',
    ]);
    expect(ARRANGED_PRESETS).toHaveLength(25);
  });

  it('parses hex input', () => {
    expect(parseHex('#2F5CC0')).toBe('2f5cc0');
    expect(parseHex('2f5cc0')).toBe('2f5cc0');
    expect(parseHex('#abc')).toBe('aabbcc');
    expect(parseHex(' 2f5cc0 ')).toBe('2f5cc0');
    expect(parseHex('2f5cc')).toBeNull();
    expect(parseHex('zzzzzz')).toBeNull();
  });
});

describe('art host', () => {
  it('normalises to an http(s) URL with a trailing slash, or empty', () => {
    expect(normaliseHost('')).toBe('');
    expect(normaliseHost('  ')).toBe('');
    expect(normaliseHost('https://example.org/art')).toBe('https://example.org/art/');
    expect(normaliseHost('https://example.org/art/?x=1#y')).toBe('https://example.org/art/');
    expect(normaliseHost('ftp://example.org/')).toBeNull();
    expect(normaliseHost('not a url')).toBeNull();
  });
});
