// Settings (brief §4.4, §5.4): output size (DECISIONS D15), fill, padding, shadow and background (D18); the art host with a Test button (DECISIONS D10).

import { useState } from 'preact/hooks';
import type { ArtApi, ArtStatus } from '../services';
import type { Settings } from '../types';
import { DEFAULT_SETTINGS, OUTPUT_SIZES, backgroundColour, outputSize } from '../types';
import { Dialog } from './Dialog';
import { artLine, normaliseHost } from './artText';
import { describeError } from './errors';

export interface SettingsDialogProps {
  settings: Settings;
  art: ArtApi;
  status: ArtStatus;
  onSave: (s: Settings) => Promise<void>;
  onClose: () => void;
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;

function NumberRange(p: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <div class="field number-range">
      <label for={p.id}>{p.label}</label>
      <input
        type="range"
        min={p.min}
        max={p.max}
        value={p.value}
        disabled={p.disabled}
        aria-label={`${p.label} slider`}
        aria-valuetext={`${p.value}${p.unit}`}
        onInput={(e) => p.onChange(clamp(Number((e.currentTarget as HTMLInputElement).value), p.min, p.max))}
      />
      <span class="number-wrap">
        <input
          id={p.id}
          type="number"
          min={p.min}
          max={p.max}
          value={p.value}
          disabled={p.disabled}
          onChange={(e) =>
            p.onChange(clamp(Number((e.currentTarget as HTMLInputElement).value), p.min, p.max))
          }
        />
        <span aria-hidden="true">{p.unit}</span>
      </span>
    </div>
  );
}

export function SettingsDialog(p: SettingsDialogProps) {
  const [draft, setDraft] = useState<Settings>(p.settings);
  const [hostText, setHostText] = useState(p.settings.artHost);
  const [hostError, setHostError] = useState<string | null>(null);
  const [bgText, setBgText] = useState(p.settings.background);
  const [bgError, setBgError] = useState<string | null>(null);
  const [tested, setTested] = useState<ArtStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

  const host = (): string | null => {
    const h = normaliseHost(hostText);
    setHostError(
      h === null
        ? 'Enter a web address starting with https://, or leave it empty to turn online labels off.'
        : null,
    );
    return h;
  };

  const background = (): string | null => {
    const b = backgroundColour(bgText);
    setBgError(
      b === null
        ? 'Enter a hex colour such as #ffffff, or leave it empty for a transparent background.'
        : null,
    );
    return b;
  };
  const bgShown = backgroundColour(bgText);

  const test = async () => {
    const h = host();
    if (h === null) return;
    if (h === '') {
      setTested({ state: 'off' });
      return;
    }
    setTesting(true);
    try {
      setTested(await p.art.test(h));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setTested({ state: 'unavailable', host: h, message: `Online labels are unavailable: ${why}` });
    } finally {
      setTesting(false);
    }
  };

  const save = async (e: Event) => {
    e.preventDefault();
    const b = background();
    const h = host();
    if (h === null || b === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      await p.onSave({ ...draft, background: b, artHost: h });
      p.onClose();
    } catch (err) {
      setSaveError(`The settings weren't saved. ${describeError(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const shown = tested ?? (hostText.trim() === p.settings.artHost ? p.status : null);

  return (
    <Dialog title="Settings" onClose={p.onClose} class="dialog-settings">
      <form onSubmit={save}>
        <fieldset>
          <legend>Output image</legend>
          <div class="field">
            <label for="set-size">Image size</label>
            <select
              id="set-size"
              value={String(draft.sizePx)}
              aria-describedby="set-size-note"
              onChange={(e) =>
                set({ sizePx: outputSize(Number((e.currentTarget as HTMLSelectElement).value)) })
              }
            >
              {OUTPUT_SIZES.map((n) => (
                <option key={n} value={String(n)}>
                  {n} × {n} px{n === DEFAULT_SETTINGS.sizePx ? ' (default)' : ''}
                </option>
              ))}
            </select>
            <p id="set-size-note" class="hint">
              Every PNG is square. The cart looks the same at every size.
            </p>
          </div>
          <NumberRange
            id="set-fill"
            label="Cart size"
            unit="%"
            min={50}
            max={100}
            value={draft.fillPercent}
            onChange={(fillPercent) => set({ fillPercent })}
          />
          <NumberRange
            id="set-pad"
            label="Padding (at 1000 px)"
            unit=" px"
            min={0}
            max={200}
            value={draft.paddingPx}
            onChange={(paddingPx) => set({ paddingPx })}
          />
          <div class="field">
            <label class="check">
              <input
                type="checkbox"
                checked={draft.shadow}
                onChange={(e) => set({ shadow: (e.currentTarget as HTMLInputElement).checked })}
              />
              Drop shadow
            </label>
          </div>
          <NumberRange
            id="set-shadow"
            label="Shadow strength"
            unit="%"
            min={0}
            max={100}
            value={draft.shadowStrength}
            disabled={!draft.shadow}
            onChange={(shadowStrength) => set({ shadowStrength })}
          />
          <div class="field">
            <label for="set-bg">Background</label>
            <div class="row colour-field">
              <input
                type="color"
                value={bgShown || '#ffffff'}
                aria-label="Background colour picker"
                onInput={(e) => {
                  setBgText((e.currentTarget as HTMLInputElement).value);
                  setBgError(null);
                }}
              />
              <input
                id="set-bg"
                type="text"
                size={10}
                spellcheck={false}
                autoComplete="off"
                placeholder="Transparent"
                maxLength={9}
                value={bgText}
                aria-invalid={bgError ? 'true' : 'false'}
                aria-describedby={`set-bg-note${bgError ? ' set-bg-err' : ''}`}
                onInput={(e) => {
                  setBgText((e.currentTarget as HTMLInputElement).value);
                  setBgError(null);
                }}
                onBlur={() => {
                  const b = backgroundColour(bgText);
                  if (b !== null) setBgText(b);
                }}
              />
              <button
                type="button"
                disabled={bgText.trim() === ''}
                onClick={() => {
                  setBgText('');
                  setBgError(null);
                }}
              >
                Transparent
              </button>
            </div>
            {bgError && (
              <p id="set-bg-err" class="field-error" role="alert">
                {bgError}
              </p>
            )}
            <p id="set-bg-note" class="hint">
              A hex colour such as #ffffff fills the space around the cart. Leave it empty for a transparent
              background.
            </p>
          </div>
          <button
            type="button"
            class="link"
            onClick={() => {
              setDraft((d) => ({ ...DEFAULT_SETTINGS, artHost: d.artHost }));
              setBgText(DEFAULT_SETTINGS.background);
              setBgError(null);
            }}
          >
            Restore output defaults
          </button>
        </fieldset>
        <fieldset>
          <legend>Online labels</legend>
          <div class="field">
            <label for="set-host">Art host</label>
            <div class="row">
              <input
                id="set-host"
                type="url"
                inputMode="url"
                placeholder="https://example.org/art/"
                value={hostText}
                aria-invalid={hostError ? 'true' : 'false'}
                aria-describedby={`set-host-note${hostError ? ' set-host-err' : ''}`}
                onInput={(e) => {
                  setHostText((e.currentTarget as HTMLInputElement).value);
                  setHostError(null);
                  setTested(null);
                }}
              />
              <button type="button" onClick={() => void test()} disabled={testing}>
                {testing ? 'Testing…' : 'Test'}
              </button>
            </div>
            {hostError && (
              <p id="set-host-err" class="field-error" role="alert">
                {hostError}
              </p>
            )}
            <p id="set-host-note" class="hint">
              Labels are looked up by each ROM's CRC. Only the CRC-keyed index and label files are requested;
              no file names or ROM data leave your computer. Leave empty to turn online labels off.
            </p>
            {shown && (
              <p class={`art-status art-${shown.state}`} role="status">
                {shown.state === 'off' ? 'Online labels are off.' : artLine(shown)}
              </p>
            )}
          </div>
        </fieldset>
        {saveError && (
          <p class="field-error" role="alert">
            {saveError}
          </p>
        )}
        <div class="dialog-actions">
          <button type="button" onClick={p.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
