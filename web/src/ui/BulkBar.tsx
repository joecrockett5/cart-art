// Bulk actions for the selection (brief §5.3): shape, colour and finish for every selected cart, fetch missing
// labels, download the selection.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Outline } from '../types';
import { ColourField, FINISHES, Palette } from './ShellControls';
import type { ShellAction } from './labels';

export interface BulkBarProps {
  count: number;
  /** Selected GB/GBC carts (shape applies to these only). */
  shaped: number;
  /** Selected carts whose shell can't be edited. */
  locked: number;
  busy: boolean;
  onlineOk: boolean;
  onlineHint: string;
  onShell: (a: ShellAction) => void;
  onFetchMissing: () => void;
  onDownload: () => void;
  onClear: () => void;
}

const SHAPES: readonly { value: Outline; label: string; title?: string }[] = [
  { value: 'auto', label: 'Auto', title: 'The shape from the header' },
  { value: 'notched', label: 'Notched' },
  { value: 'rounded', label: 'Rounded' },
];

export function BulkBar(p: BulkBarProps) {
  const [colourOpen, setColourOpen] = useState(false);
  const [custom, setCustom] = useState('2f5cc0');
  const pop = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!colourOpen) return;
    pop.current?.querySelector<HTMLElement>('button')?.focus();
    const onDown = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && e.target !== opener.current) setColourOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [colourOpen]);

  /** One edit at a time: while one runs the buttons are `aria-disabled` and do nothing. */
  const act = (a: ShellAction) => {
    if (!p.busy) p.onShell(a);
  };

  const close = () => {
    setColourOpen(false);
    opener.current?.focus();
  };

  return (
    <div class="bulkbar" role="region" aria-label="Edit the selected carts">
      <strong class="bulk-count">{p.count.toLocaleString('en')} selected</strong>
      {/* Not a disabled fieldset: disabling the focused control while an edit runs would drop focus to the page.
          Buttons, not selects: a select applies on every arrow key, which would edit the whole selection. */}
      <div class="bulk-shell" role="group" aria-label="Shell for the selected carts" aria-busy={p.busy}>
        <div class="bulk-choices" role="group" aria-labelledby="bulk-shape-l">
          <span id="bulk-shape-l" class="bulk-label">
            Shape
          </span>
          {SHAPES.map((o) => (
            <button
              key={o.value}
              type="button"
              disabled={p.shaped === 0}
              aria-disabled={p.busy || undefined}
              title={p.shaped === 0 ? 'GBA carts have one shape' : o.title}
              onClick={() => act({ type: 'outline', outline: o.value })}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div class="popover-wrap">
          <button
            ref={opener}
            type="button"
            aria-expanded={colourOpen}
            aria-controls="bulk-colour"
            aria-disabled={p.busy || undefined}
            onClick={() => !p.busy && setColourOpen((o) => !o)}
          >
            Colour…
          </button>
          {colourOpen && (
            <div
              ref={pop}
              id="bulk-colour"
              class="popover"
              role="group"
              aria-label="Colour for the selected carts"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  close();
                }
              }}
            >
              <Palette
                onAutomatic={() => {
                  act({ type: 'automatic' });
                  close();
                }}
                onPreset={(colour, finish) => {
                  act({ type: 'preset', colour, finish });
                  close();
                }}
              />
              <ColourField colour={custom} onColour={setCustom} />
              <div class="row">
                <button
                  type="button"
                  class="primary"
                  onClick={() => {
                    act({ type: 'colour', colour: custom });
                    close();
                  }}
                >
                  Use #{custom}
                </button>
              </div>
            </div>
          )}
        </div>
        <div class="bulk-choices" role="group" aria-labelledby="bulk-finish-l">
          <span id="bulk-finish-l" class="bulk-label">
            Finish
          </span>
          {FINISHES.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-disabled={p.busy || undefined}
              onClick={() => act({ type: 'finish', finish: o.value })}
            >
              {o.label}
            </button>
          ))}
        </div>
        <button type="button" aria-disabled={p.busy || undefined} onClick={() => act({ type: 'default' })}>
          Default shell
        </button>
      </div>
      {p.locked > 0 && (
        <span class="hint">
          {p.locked} can't have a shell line and {p.locked === 1 ? 'is' : 'are'} skipped for shells.
        </span>
      )}
      <span class="spacer" />
      <button
        type="button"
        onClick={p.onFetchMissing}
        disabled={p.busy || !p.onlineOk}
        title={p.onlineOk ? undefined : p.onlineHint}
      >
        Fetch missing labels
      </button>
      <button type="button" class="primary" onClick={p.onDownload} disabled={p.busy}>
        Download {p.count === 1 ? '1 PNG' : `${p.count.toLocaleString('en')} PNGs`}
      </button>
      <button type="button" onClick={p.onClear} aria-label="Clear the selection">
        Clear
      </button>
      {!p.onlineOk && <span class="hint bulk-hint">{p.onlineHint}</span>}
    </div>
  );
}
