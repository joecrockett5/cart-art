import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION,
  hiddenCount,
  prune,
  selectAll,
  selectFiltered,
  selectNone,
  selectRange,
  setOne,
  toggle,
} from './selection';

const order = ['a', 'b', 'c', 'd', 'e', 'f'];
const ids = (s: { ids: ReadonlySet<string> }) => [...s.ids].sort();

describe('selection', () => {
  it('toggles and moves the anchor', () => {
    let s = toggle(EMPTY_SELECTION, 'b');
    expect(ids(s)).toEqual(['b']);
    expect(s.anchor).toBe('b');
    s = toggle(s, 'b');
    expect(ids(s)).toEqual([]);
    expect(s.anchor).toBe('b');
  });

  it('selects a range forwards and backwards from the anchor, which stays put', () => {
    const s = toggle(EMPTY_SELECTION, 'b');
    const fwd = selectRange(s, order, 'e');
    expect(ids(fwd)).toEqual(['b', 'c', 'd', 'e']);
    expect(fwd.anchor).toBe('b');
    const back = selectRange(toggle(EMPTY_SELECTION, 'e'), order, 'c');
    expect(ids(back)).toEqual(['c', 'd', 'e']);
  });

  it('adds a range to an existing selection', () => {
    let s = toggle(EMPTY_SELECTION, 'f');
    s = toggle(s, 'a');
    s = selectRange(s, order, 'b');
    expect(ids(s)).toEqual(['a', 'b', 'f']);
  });

  it('selects only the target with no anchor, or an anchor hidden by the filter', () => {
    expect(ids(selectRange(EMPTY_SELECTION, order, 'c'))).toEqual(['c']);
    const hiddenAnchor = toggle(EMPTY_SELECTION, 'z');
    const s = selectRange(hiddenAnchor, order, 'c');
    expect(ids(s)).toEqual(['c', 'z']);
    expect(s.anchor).toBe('c');
  });

  it('ignores a target that is not in the order', () => {
    const s = toggle(EMPTY_SELECTION, 'a');
    expect(selectRange(s, order, 'nope')).toBe(s);
  });

  it('select all, none and filtered', () => {
    expect(ids(selectAll(order))).toEqual(order);
    expect(ids(selectNone())).toEqual([]);
    const s = selectFiltered(['b', 'd']);
    expect(ids(s)).toEqual(['b', 'd']);
    expect(s.anchor).toBeNull();
  });

  it('select filtered replaces, rather than adds to, the selection', () => {
    const s = setOne(EMPTY_SELECTION, 'a', true);
    expect(ids(selectFiltered(['c']))).toEqual(['c']);
    expect(s.ids.has('a')).toBe(true);
  });

  it('counts selected carts hidden by the filter', () => {
    const s = selectAll(order);
    expect(hiddenCount(s, ['a', 'b'])).toBe(4);
    expect(hiddenCount(EMPTY_SELECTION, [])).toBe(0);
  });

  it('prunes ids that no longer exist and keeps identity when nothing changes', () => {
    const s = toggle(selectAll(['a', 'b', 'c']), 'c');
    expect(prune(s, new Set(['a', 'b', 'c']))).toBe(s);
    const p = prune(toggle(EMPTY_SELECTION, 'x'), new Set(['a']));
    expect(ids(p)).toEqual([]);
    expect(p.anchor).toBeNull();
  });
});
