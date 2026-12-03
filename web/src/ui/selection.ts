// Selection model for the grid (brief §5.3, .claude/rules/web.md): pure functions over cart ids, so the grid, the
// toolbar and the tests share one set of rules.

export interface Selection {
  /** Selected cart ids. Hidden (filtered-out) carts stay selected until cleared. */
  ids: ReadonlySet<string>;
  /** The last card toggled or clicked: one end of a Shift range. */
  anchor: string | null;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

export function toggle(sel: Selection, id: string): Selection {
  const ids = new Set(sel.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

/** Set one id on or off (keeps the anchor at it). */
export function setOne(sel: Selection, id: string, on: boolean): Selection {
  const ids = new Set(sel.ids);
  if (on) ids.add(id);
  else ids.delete(id);
  return { ids, anchor: id };
}

/**
 * Shift+click / Shift+Space: select every id between the anchor and `target` in the current (filtered, sorted)
 * order, adding to the selection. With no anchor, or an anchor that is not visible, it selects `target` alone.
 * The anchor does not move, so successive Shift+clicks grow or shrink the range from the same end.
 */
export function selectRange(sel: Selection, order: readonly string[], target: string): Selection {
  const to = order.indexOf(target);
  if (to < 0) return sel;
  const from = sel.anchor === null ? -1 : order.indexOf(sel.anchor);
  if (from < 0) return setOne(sel, target, true);
  const [a, b] = from <= to ? [from, to] : [to, from];
  const ids = new Set(sel.ids);
  for (let i = a; i <= b; i++) ids.add(order[i]!);
  return { ids, anchor: sel.anchor };
}

/** Every cart in the library, visible or not. */
export function selectAll(all: readonly string[]): Selection {
  return { ids: new Set(all), anchor: null };
}

export function selectNone(): Selection {
  return { ids: new Set(), anchor: null };
}

/** Exactly the carts that pass the current filter (replaces the selection). */
export function selectFiltered(visible: readonly string[]): Selection {
  return { ids: new Set(visible), anchor: null };
}

/** Drop ids that no longer exist (after a reload of the library). */
export function prune(sel: Selection, existing: ReadonlySet<string>): Selection {
  const ids = new Set([...sel.ids].filter((id) => existing.has(id)));
  if (ids.size === sel.ids.size && (sel.anchor === null || existing.has(sel.anchor))) return sel;
  return { ids, anchor: sel.anchor !== null && existing.has(sel.anchor) ? sel.anchor : null };
}

/** How many selected carts the current filter hides. */
export function hiddenCount(sel: Selection, visible: readonly string[]): number {
  if (sel.ids.size === 0) return 0;
  let shown = 0;
  for (const id of visible) if (sel.ids.has(id)) shown++;
  return sel.ids.size - shown;
}
