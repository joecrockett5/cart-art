// Ported from slot (https://github.com/BrandonKowalski/slot) at 07c4a33:
//   crates/slot-ui/src/shell.rs (`shell_presets`), crates/slot-ui/src/palette.rs (`arranged`, `chroma`, `light`, `hue`)
// Changes: TypeScript translation; the presets are written out as resolved values (name, rrggbb, finish) instead of
//   being looked up from the header tables; `Translucent` is called `clear` as in `cart_shell.txt`; `arranged`
//   returns the presets themselves (neutrals, then colours) rather than indices.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

import type { Finish } from '../types';

export interface Preset {
  name: string;
  /** rrggbb, lower case. */
  colour: string;
  finish: Finish;
}

/** `shell_presets()` in definition order (docs/research/05-studio-ux.md §3). */
export const SHELL_PRESETS: readonly Preset[] = [
  { name: 'Game Boy grey', colour: '9a978f', finish: 'solid' },
  { name: 'Game Boy black', colour: '333031', finish: 'solid' },
  { name: 'Game Boy Color clear', colour: '7c7a8a', finish: 'clear' },
  { name: 'Advance charcoal', colour: '35353a', finish: 'solid' },
  { name: 'Advance Video grey', colour: 'c6c6c9', finish: 'solid' },
  { name: 'Pokémon Ruby', colour: 'c2332e', finish: 'clear' },
  { name: 'Pokémon Sapphire', colour: '2f5cc0', finish: 'clear' },
  { name: 'Pokémon Emerald', colour: '399c3c', finish: 'clear' },
  { name: 'Pokémon FireRed', colour: 'd85224', finish: 'solid' },
  { name: 'Pokémon LeafGreen', colour: '63b044', finish: 'solid' },
  { name: 'Boktai clear', colour: 'd9dbd8', finish: 'clear' },
  { name: 'Drill Dozer red', colour: 'a9513b', finish: 'solid' },
  { name: 'Yoshi green', colour: '2f8f4e', finish: 'solid' },
  { name: 'WarioWare smoke', colour: '5f6264', finish: 'clear' },
  { name: 'Made in Wario white', colour: 'eceee8', finish: 'solid' },
  { name: 'Pokémon Gold', colour: 'b38b3a', finish: 'solid' },
  { name: 'Pokémon Silver', colour: 'a9aaa7', finish: 'solid' },
  { name: 'Pokémon Crystal', colour: '86b9bf', finish: 'glitter' },
  { name: 'Kirby pink', colour: 'ec94b4', finish: 'clear' },
  { name: 'Command Master turquoise', colour: '1f9fb6', finish: 'clear' },
  { name: 'Chee-Chai Alien orange', colour: 'f0a95e', finish: 'clear' },
  { name: 'Pinball yellow', colour: 'e2b413', finish: 'solid' },
  { name: 'Pokémon Red', colour: 'c0282c', finish: 'solid' },
  { name: 'Pokémon Blue', colour: '2b3a88', finish: 'solid' },
  { name: 'Pokémon Yellow', colour: 'e9a826', finish: 'solid' },
];

type Rgb = [number, number, number];

export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function chroma([r, g, b]: Rgb): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function light([r, g, b]: Rgb): number {
  return Math.fround(
    Math.fround(Math.fround(0.2126 * r) + Math.fround(0.7152 * g)) + Math.fround(0.0722 * b),
  );
}

function hue(rgb: Rgb): number {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const d = chroma(rgb);
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const raw = h * 60 + 360;
  const deg = ((raw % 360) + 360) % 360;
  return deg >= 350 ? deg - 360 : deg;
}

/** `arranged()`: neutrals (chroma < 24) light → dark, then colours by hue (≥ 350° wraps so deep reds lead). */
export function arranged(presets: readonly Preset[] = SHELL_PRESETS): {
  neutrals: Preset[];
  colours: Preset[];
} {
  const neutrals = presets.filter((p) => chroma(rgbOf(p.colour)) < 24);
  const colours = presets.filter((p) => chroma(rgbOf(p.colour)) >= 24);
  neutrals.sort((a, b) => light(rgbOf(b.colour)) - light(rgbOf(a.colour)));
  colours.sort((a, b) => hue(rgbOf(a.colour)) - hue(rgbOf(b.colour)));
  return { neutrals, colours };
}

/** All 25 presets in display order. */
export const ARRANGED_PRESETS: readonly Preset[] = (() => {
  const { neutrals, colours } = arranged();
  return [...neutrals, ...colours];
})();

export function presetFor(colour: string, finish?: Finish): Preset | undefined {
  return SHELL_PRESETS.find((p) => p.colour === colour && (finish === undefined || p.finish === finish));
}

/** `#rgb` / `rrggbb` / `#rrggbb` (either case) → `rrggbb`, or null. */
export function parseHex(input: string): string | null {
  const s = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return s
      .toLowerCase()
      .split('')
      .map((c) => c + c)
      .join('');
  }
  return null;
}

/** Black or white text on a swatch of this colour. */
export function inkOn(hex: string): '#000' | '#fff' {
  const [r, g, b] = rgbOf(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? '#000' : '#fff';
}
