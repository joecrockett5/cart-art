import { describe, expect, it } from 'vitest';
import { gridKey, type KeyLike } from './gridKeys';

const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

// 10 cards in 4 columns: rows [0-3] [4-7] [8-9].
const at = (key: string, index: number, mods?: Partial<KeyLike>) => gridKey(k(key, mods), index, 10, 4, 2);

describe('gridKey', () => {
  it('moves with the arrows, clamped to the grid', () => {
    expect(at('ArrowRight', 0)).toEqual({ type: 'focus', index: 1, extend: false });
    expect(at('ArrowLeft', 0)).toEqual({ type: 'focus', index: 0, extend: false });
    expect(at('ArrowDown', 1)).toEqual({ type: 'focus', index: 5, extend: false });
    expect(at('ArrowUp', 5)).toEqual({ type: 'focus', index: 1, extend: false });
    expect(at('ArrowUp', 2)).toEqual({ type: 'focus', index: 2, extend: false });
    expect(at('ArrowRight', 9)).toEqual({ type: 'focus', index: 9, extend: false });
  });

  it('ArrowDown onto a short last row goes to the last card', () => {
    expect(at('ArrowDown', 7)).toEqual({ type: 'focus', index: 9, extend: false });
    expect(at('ArrowDown', 9)).toEqual({ type: 'focus', index: 9, extend: false });
  });

  it('Home, End and Page keys', () => {
    expect(at('Home', 6)).toMatchObject({ index: 0 });
    expect(at('End', 1)).toMatchObject({ index: 9 });
    expect(at('PageDown', 0)).toMatchObject({ index: 8 });
    expect(at('PageUp', 9)).toMatchObject({ index: 1 });
  });

  it('Shift with movement extends the selection', () => {
    expect(at('ArrowRight', 2, { shiftKey: true })).toEqual({ type: 'focus', index: 3, extend: true });
    expect(at('End', 2, { shiftKey: true })).toEqual({ type: 'focus', index: 9, extend: true });
  });

  it('Space toggles, Shift+Space selects a range, Enter opens, Escape clears', () => {
    expect(at(' ', 3)).toEqual({ type: 'toggle', index: 3 });
    expect(at(' ', 3, { shiftKey: true })).toEqual({ type: 'range', index: 3 });
    expect(at('Enter', 4)).toEqual({ type: 'open', index: 4 });
    expect(at('Escape', 4)).toEqual({ type: 'selectNone' });
  });

  it('Ctrl+A and Cmd+A select all; other modified keys are left to the browser', () => {
    expect(at('a', 0, { ctrlKey: true })).toEqual({ type: 'selectAll' });
    expect(at('A', 0, { metaKey: true })).toEqual({ type: 'selectAll' });
    expect(at('ArrowRight', 0, { ctrlKey: true })).toBeNull();
    expect(at('ArrowRight', 0, { altKey: true })).toBeNull();
    expect(at('x', 0)).toBeNull();
  });

  it('does nothing in an empty grid', () => {
    expect(gridKey(k('ArrowRight'), 0, 0, 4, 2)).toBeNull();
  });
});
