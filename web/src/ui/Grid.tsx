// The virtualised cart grid (ARCHITECTURE §10): only the rows in view (plus a little overscan, plus the focused
// card's row) are in the DOM, so 1000+ carts scroll smoothly. ARIA grid with a roving tabindex; the keyboard rules
// are in gridKeys.ts.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CartView } from '../types';
import { CartCard } from './CartCard';
import { gridKey } from './gridKeys';
import type { Selection } from './selection';

export const CARD_MIN = 176;
export const GAP = 12;
/** Card height = width × THUMB_RATIO + META_H. */
const THUMB_RATIO = 0.82;
const META_H = 74;
const OVERSCAN = 2;

export interface GridLayout {
  columns: number;
  cardW: number;
  rowH: number;
}

export function layoutFor(width: number): GridLayout {
  const w = Math.max(CARD_MIN, width);
  const columns = Math.max(1, Math.floor((w + GAP) / (CARD_MIN + GAP)));
  const cardW = (w - GAP * (columns - 1)) / columns;
  return { columns, cardW, rowH: Math.round(cardW * THUMB_RATIO + META_H) + GAP };
}

export interface GridProps {
  views: readonly CartView[];
  selection: Selection;
  focusIndex: number;
  onFocusIndex: (i: number) => void;
  /** Toggle (plain), range (shift) or toggle (ctrl/cmd) from a pointer. */
  onPointerSelect: (index: number, mode: 'toggle' | 'range') => void;
  onKeySelect: (
    action: { type: 'toggle' | 'range'; index: number } | { type: 'extend'; from: number; to: number },
  ) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  onOpen: (index: number) => void;
  /** Initial size where layout is unknown (tests). */
  initialSize?: { width: number; height: number };
}

export function Grid(p: GridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(p.initialSize ?? { width: 960, height: 600 });
  const [scrollTop, setScrollTop] = useState(0);
  const wantFocus = useRef(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => layoutFor(size.width), [size.width]);
  const count = p.views.length;
  const rows = Math.ceil(count / layout.columns);
  const focus = Math.min(Math.max(0, p.focusIndex), Math.max(0, count - 1));

  const first = Math.max(0, Math.floor(scrollTop / layout.rowH) - OVERSCAN);
  const last = Math.min(rows - 1, Math.ceil((scrollTop + size.height) / layout.rowH) + OVERSCAN);
  const focusRow = Math.floor(focus / layout.columns);

  const rowIndexes: number[] = [];
  for (let r = first; r <= last; r++) rowIndexes.push(r);
  if (count > 0 && (focusRow < first || focusRow > last)) rowIndexes.push(focusRow);

  const scrollToIndex = useCallback(
    (i: number) => {
      const el = scroller.current;
      if (!el) return;
      const r = Math.floor(i / layout.columns);
      const top = r * layout.rowH;
      const bottom = top + layout.rowH - GAP;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
      setScrollTop(el.scrollTop);
    },
    [layout],
  );

  // Move DOM focus to the focused card after keyboard navigation. A layout effect, so focus has moved before the
  // next key arrives (a plain effect waits for an animation frame, and fast typing would hit the old card).
  useLayoutEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    const cell = scroller.current?.querySelector<HTMLElement>(`[data-index="${focus}"]`);
    cell?.focus({ preventScroll: true });
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (!target.matches('[role="gridcell"]')) return;
    // The cell that got the key, which can run ahead of the `focus` state (e.g. focus moved by a screen reader).
    const from = Number(target.dataset.index ?? focus);
    const pageRows = Math.max(1, Math.floor(size.height / layout.rowH));
    const a = gridKey(e, from, count, layout.columns, pageRows);
    if (!a) return;
    e.preventDefault();
    switch (a.type) {
      case 'focus':
        if (a.extend) p.onKeySelect({ type: 'extend', from, to: a.index });
        wantFocus.current = true;
        scrollToIndex(a.index);
        p.onFocusIndex(a.index);
        break;
      case 'toggle':
      case 'range':
        p.onKeySelect(a);
        break;
      case 'open':
        p.onOpen(a.index);
        break;
      case 'selectAll':
        p.onSelectAll();
        break;
      case 'selectNone':
        p.onSelectNone();
        break;
    }
  };

  const onPointer = useCallback(
    (index: number, e: MouseEvent, viaCheckbox: boolean) => {
      p.onFocusIndex(index);
      if (e.shiftKey) p.onPointerSelect(index, 'range');
      else p.onPointerSelect(index, 'toggle');
      if (!viaCheckbox) (e.currentTarget as HTMLElement | null)?.focus?.();
    },
    [p.onFocusIndex, p.onPointerSelect],
  );
  const onFocusCell = useCallback(
    (i: number) => i !== p.focusIndex && p.onFocusIndex(i),
    [p.focusIndex, p.onFocusIndex],
  );

  return (
    <div
      ref={scroller}
      class="grid-scroll"
      onScroll={(e) => setScrollTop((e.currentTarget as HTMLDivElement).scrollTop)}
    >
      <div
        role="grid"
        aria-label="Carts"
        aria-multiselectable="true"
        aria-rowcount={rows}
        aria-colcount={layout.columns}
        class="grid"
        style={{ height: `${Math.max(0, rows * layout.rowH - GAP)}px` }}
        onKeyDown={onKeyDown}
      >
        {rowIndexes.map((r) => {
          const cells: CartView[] = p.views.slice(r * layout.columns, (r + 1) * layout.columns) as CartView[];
          return (
            <div
              key={r}
              role="row"
              aria-rowindex={r + 1}
              class="grid-row"
              style={{
                transform: `translateY(${r * layout.rowH}px)`,
                gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
                height: `${layout.rowH - GAP}px`,
              }}
            >
              {cells.map((v, c) => {
                const i = r * layout.columns + c;
                return (
                  <CartCard
                    key={v.rom.id}
                    view={v}
                    index={i}
                    col={c}
                    selected={p.selection.ids.has(v.rom.id)}
                    focused={i === focus}
                    onPointer={onPointer}
                    onOpen={p.onOpen}
                    onFocusCell={onFocusCell}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
