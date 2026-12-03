// Shell controls shared by the editor and the bulk bar: slot's palette (Automatic first, then the 25 presets in
// `arranged()` order), a custom colour picker with a hex field, finish and shape segmented controls.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Finish, Outline } from '../types';
import { throttle } from './context';
import { ARRANGED_PRESETS, arranged, inkOn, parseHex } from './palette';

const NEUTRALS = arranged().neutrals.length;

let uid = 0;
const useId = (p: string) => useRef(`${p}-${++uid}`).current;

export interface PaletteProps {
  /** Current colour and finish (to mark the chip in use); undefined in bulk mode. */
  colour?: string;
  finish?: Finish;
  /** The current shell is the header default. */
  automatic?: boolean;
  onAutomatic: () => void;
  onPreset: (colour: string, finish: Finish) => void;
  disabled?: boolean;
  automaticLabel?: string;
}

export function Palette(p: PaletteProps) {
  return (
    <div class="palette" role="group" aria-label="Slot palette">
      <button
        type="button"
        class="swatch swatch-auto"
        aria-pressed={!!p.automatic}
        disabled={p.disabled}
        title={p.automaticLabel ?? 'Automatic (from the header)'}
        aria-label={p.automaticLabel ?? 'Automatic (from the header)'}
        onClick={p.onAutomatic}
      >
        <span aria-hidden="true">A</span>
      </button>
      {ARRANGED_PRESETS.map((x, i) => {
        const on = !p.automatic && p.colour === x.colour && p.finish === x.finish;
        return (
          <button
            key={x.name}
            type="button"
            class={`swatch finish-${x.finish}${i === NEUTRALS ? ' group-start' : ''}`}
            style={{ '--swatch': `#${x.colour}`, color: inkOn(x.colour) }}
            aria-pressed={on}
            aria-label={`${x.name}, ${x.finish}`}
            title={`${x.name} (#${x.colour}, ${x.finish})`}
            disabled={p.disabled}
            onClick={() => p.onPreset(x.colour, x.finish)}
          >
            {on && <span aria-hidden="true">✓</span>}
          </button>
        );
      })}
    </div>
  );
}

export interface ColourFieldProps {
  colour: string;
  onColour: (hex: string) => void;
  disabled?: boolean;
}

/** Native colour picker plus a validated hex text field. Picker drags are throttled. */
export function ColourField(p: ColourFieldProps) {
  const pickId = useId('pick');
  const hexId = useId('hex');
  const errId = useId('hexerr');
  const [text, setText] = useState(p.colour);
  const [error, setError] = useState<string | null>(null);
  const onColour = useRef(p.onColour);
  onColour.current = p.onColour;
  const thr = useMemo(() => throttle<string>((v) => onColour.current(v), 120), []);
  useEffect(() => {
    setText(p.colour);
    setError(null);
  }, [p.colour]);

  const commit = () => {
    const v = parseHex(text);
    if (v === null) {
      setError('Enter 6 hex digits, like 2f5cc0 or #2F5CC0.');
      return;
    }
    setError(null);
    setText(v);
    if (v !== p.colour) p.onColour(v);
  };

  return (
    <div class="colour-field">
      <label for={pickId}>Custom colour</label>
      <input
        id={pickId}
        type="color"
        value={`#${p.colour}`}
        disabled={p.disabled}
        onInput={(e) => thr((e.currentTarget as HTMLInputElement).value.slice(1).toLowerCase())}
        onChange={() => thr.flush()}
      />
      <label for={hexId}>Hex</label>
      <span class="hex-wrap">
        <span aria-hidden="true">#</span>
        <input
          id={hexId}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellcheck={false}
          maxLength={7}
          size={8}
          value={text}
          disabled={p.disabled}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error ? errId : undefined}
          onInput={(e) => {
            setText((e.currentTarget as HTMLInputElement).value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
          onBlur={() => text !== p.colour && commit()}
        />
      </span>
      {error && (
        <span id={errId} class="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export interface SegmentedProps<T extends string> {
  label: string;
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}

/** A radio group drawn as a segmented control (arrow keys move between options, as native radios do). */
export function Segmented<T extends string>(p: SegmentedProps<T>) {
  const name = useId('seg');
  return (
    <fieldset class="segmented" disabled={p.disabled}>
      <legend>{p.label}</legend>
      <div class="segments">
        {p.options.map((o) => (
          <label key={o.value} class={p.value === o.value ? 'on' : ''}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={p.value === o.value}
              onChange={() => p.onChange(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const FINISHES: readonly { value: Finish; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'clear', label: 'Clear' },
  { value: 'glitter', label: 'Glitter' },
];

export function outlineOptions(autoShape?: string): { value: Outline; label: string }[] {
  return [
    { value: 'auto', label: autoShape ? `Auto (${autoShape})` : 'Auto' },
    { value: 'notched', label: 'Notched' },
    { value: 'rounded', label: 'Rounded' },
  ];
}
