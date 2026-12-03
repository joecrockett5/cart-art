// Filter and sort for the grid (brief §5.3, 05 §6 P0).

import type { CartSource, CartView, System } from '../types';
import { SYSTEMS } from '../types';

export type SortKey = 'name' | 'system' | 'source';

export interface FilterState {
  /** Systems shown; empty = all. */
  systems: ReadonlySet<System>;
  /** Case- and accent-insensitive substring of the stem, title or game code. */
  text: string;
  sort: SortKey;
}

export const DEFAULT_FILTER: FilterState = { systems: new Set(), text: '', sort: 'system' };

/** Lower case, NFD with combining marks removed, so "pokemon" finds "Pokémon". */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/** The one badge a grid card shows: edited beats online beats imported beats default. */
export function cartSource(v: Pick<CartView, 'shellSource' | 'labelSource'>): CartSource {
  const s = [v.shellSource, v.labelSource];
  if (s.includes('edited')) return 'edited';
  if (s.includes('online')) return 'online';
  if (s.includes('imported')) return 'imported';
  return 'default';
}

const SOURCE_ORDER: Record<CartSource, number> = { edited: 0, online: 1, imported: 2, default: 3 };
const SYSTEM_ORDER: Record<System, number> = { GBA: 0, GB: 1, GBC: 2 };

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function matches(v: CartView, f: Pick<FilterState, 'systems' | 'text'>): boolean {
  if (f.systems.size > 0 && f.systems.size < SYSTEMS.length && !f.systems.has(v.rom.system)) return false;
  const q = fold(f.text.trim());
  if (!q) return true;
  return [v.rom.stem, v.rom.title, v.rom.gameCode].some((s) => fold(s).includes(q));
}

function byName(a: CartView, b: CartView): number {
  return collator.compare(a.rom.stem, b.rom.stem) || (a.rom.id < b.rom.id ? -1 : a.rom.id > b.rom.id ? 1 : 0);
}

export function compare(sort: SortKey): (a: CartView, b: CartView) => number {
  switch (sort) {
    case 'name':
      return (a, b) => byName(a, b) || SYSTEM_ORDER[a.rom.system] - SYSTEM_ORDER[b.rom.system];
    case 'system':
      return (a, b) => SYSTEM_ORDER[a.rom.system] - SYSTEM_ORDER[b.rom.system] || byName(a, b);
    case 'source':
      return (a, b) =>
        SOURCE_ORDER[cartSource(a)] - SOURCE_ORDER[cartSource(b)] ||
        SYSTEM_ORDER[a.rom.system] - SYSTEM_ORDER[b.rom.system] ||
        byName(a, b);
  }
}

/** The views the grid shows, in order. */
export function visibleViews(views: readonly CartView[], f: FilterState): CartView[] {
  return views.filter((v) => matches(v, f)).sort(compare(f.sort));
}
