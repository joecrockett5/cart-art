// One card in the grid: live thumbnail, stem, system and source badges (text, not colour alone), a checkbox.

import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CartView } from '../types';
import { useUi } from './context';
import { cartSource } from './filter';
import { SOURCE_TEXT, lookKey } from './labels';
import { drawThumb } from './thumbnails';

export interface CardProps {
  view: CartView;
  index: number;
  col: number;
  selected: boolean;
  focused: boolean;
  onPointer: (index: number, e: MouseEvent, viaCheckbox: boolean) => void;
  onOpen: (index: number) => void;
  onFocusCell: (index: number) => void;
}

export function Thumbnail({ view, class: cls }: { view: CartView; class?: string }) {
  const { thumbs } = useUi();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const key = lookKey(view);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const hit = thumbs.get(view);
    if (hit) {
      drawThumb(c, hit);
      setState('ready');
      return;
    }
    // Keep the old picture until the new one arrives, so an edit doesn't flash.
    return thumbs.request(view, (t) => {
      if (!t) return setState('failed');
      if (canvas.current) drawThumb(canvas.current, t);
      setState('ready');
    });
  }, [key]);
  return (
    <div class={`thumb ${cls ?? ''} ${state}`}>
      {state === 'failed' && <span class="thumb-failed">No preview</span>}
      <canvas
        ref={canvas}
        width={view.rom.system === 'GBA' ? 360 : 312}
        height={view.rom.system === 'GBA' ? 212 : 337}
        aria-hidden="true"
      />
    </div>
  );
}

function CartCardImpl(p: CardProps) {
  const { view } = p;
  const source = cartSource(view);
  const label = `${view.rom.stem}, ${view.rom.system}, ${SOURCE_TEXT[source].toLowerCase()}`;
  return (
    <div
      role="gridcell"
      aria-colindex={p.col + 1}
      aria-selected={p.selected}
      aria-label={label}
      tabIndex={p.focused ? 0 : -1}
      class={`card${p.selected ? ' selected' : ''}`}
      data-index={p.index}
      data-id={view.rom.id}
      onFocus={() => p.onFocusCell(p.index)}
      onClick={(e) => p.onPointer(p.index, e, false)}
      onDblClick={() => p.onOpen(p.index)}
    >
      <Thumbnail view={view} />
      <div class="card-meta">
        <label class="card-check" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            tabIndex={-1}
            checked={p.selected}
            aria-label={`Select ${view.rom.stem}`}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              p.onPointer(p.index, e, true);
            }}
          />
        </label>{' '}
        <span class="card-stem" title={view.rom.stem}>
          {view.rom.stem}
        </span>
      </div>{' '}
      {/* Spaces between the pieces, so the cell's visible text contains its name (label-content-name-mismatch). */}
      <div class="card-badges">
        <span class={`badge sys sys-${view.rom.system}`}>{view.rom.system}</span>{' '}
        <span class={`badge src src-${source}`}>{SOURCE_TEXT[source]}</span>{' '}
        {view.rom.headerWarning && (
          <>
            <span class="badge warn" title={view.rom.headerWarning}>
              <span aria-hidden="true">!</span>
              <span class="sr-only">{view.rom.headerWarning}</span>
            </span>{' '}
          </>
        )}
        {/* The visible word comes from `.card-edit:empty::before`, outside the cell's accessible text. */}
        <button
          type="button"
          class="card-edit"
          tabIndex={-1}
          aria-label={`Edit ${view.rom.stem}`}
          onClick={(e) => {
            e.stopPropagation();
            p.onOpen(p.index);
          }}
        />
      </div>
    </div>
  );
}

export const CartCard = memo(CartCardImpl);
