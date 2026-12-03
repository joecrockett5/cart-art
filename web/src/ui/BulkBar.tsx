// Bulk actions for the selection (brief §5.3): shape, colour and finish for every selected cart, fetch missing
// labels, download the selection.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Finish, Outline } from '../types';
import { ColourField, Palette } from './ShellControls';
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

  const close = () => {
    setColourOpen(false);
    opener.current?.focus();
  };

  return (
    <div class="bulkbar" role="region" aria-label="Edit the selected carts">
      <strong class="bulk-count">{p.count.toLocaleString('en')} selected</strong>
      <fieldset class="bulk-shell" disabled={p.busy}>
        <legend class="sr-only">Shell for the selected carts</legend>
        <label>
          Shape
          <select
            value=""
            disabled={p.shaped === 0}
            title={p.shaped === 0 ? 'GBA carts have one shape' : undefined}
            onChange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value as Outline | '';
              (e.currentTarget as HTMLSelectElement).value = '';
              if (v) p.onShell({ type: 'outline', outline: v });
            }}
          >
            <option value="">Choose…</option>
            <option value="auto">Auto (from the header)</option>
            <option value="notched">Notched</option>
            <option value="rounded">Rounded</option>
          </select>
        </label>
        <div class="popover-wrap">
          <button
            ref={opener}
            type="button"
            aria-expanded={colourOpen}
            aria-controls="bulk-colour"
            onClick={() => setColourOpen((o) => !o)}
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
                  p.onShell({ type: 'automatic' });
                  close();
                }}
                onPreset={(colour, finish) => {
                  p.onShell({ type: 'preset', colour, finish });
                  close();
                }}
              />
              <ColourField colour={custom} onColour={setCustom} />
              <div class="row">
                <button
                  type="button"
                  class="primary"
                  onClick={() => {
                    p.onShell({ type: 'colour', colour: custom });
                    close();
                  }}
                >
                  Use #{custom}
                </button>
              </div>
            </div>
          )}
        </div>
        <label>
          Finish
          <select
            value=""
            onChange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value as Finish | '';
              (e.currentTarget as HTMLSelectElement).value = '';
              if (v) p.onShell({ type: 'finish', finish: v });
            }}
          >
            <option value="">Choose…</option>
            <option value="solid">Solid</option>
            <option value="clear">Clear</option>
            <option value="glitter">Glitter</option>
          </select>
        </label>
        <button type="button" onClick={() => p.onShell({ type: 'default' })}>
          Default shell
        </button>
      </fieldset>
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
