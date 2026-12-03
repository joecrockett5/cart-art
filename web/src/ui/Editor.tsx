// The one-cart editor (brief §5.3): large live preview, shell editor, label editor, reset and download.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ArtStatus, LibraryId } from '../services';
import type { CartView, Crop, LabelOrigin, Settings } from '../types';
import { DEFAULT_CROP } from '../types';
import { CropEditor } from './CropEditor';
import { ConfirmDialog, Dialog } from './Dialog';
import { describeError } from './errors';
import { Preview } from './Preview';
import { ColourField, FINISHES, Palette, Segmented, outlineOptions } from './ShellControls';
import { useFacts, useUi } from './context';
import { sameCrop } from './crop';
import {
  KEY_NOT_OK,
  SOURCE_TEXT,
  type ShellAction,
  currentChoice,
  labelSummary,
  needsReplaceConfirm,
  sharedWith,
  shellEditFor,
} from './labels';
import { presetFor } from './palette';
import { artLine } from './artText';

export interface EditorProps {
  view: CartView;
  all: readonly CartView[];
  library: LibraryId;
  settings: Settings;
  art: ArtStatus;
  onClose: () => void;
  onViews: (updated: CartView[]) => void;
  onStatus: (message: string) => void;
  onOpenSettings: () => void;
}

interface CropState {
  source: Uint8Array;
  initial: Crop;
  origin: LabelOrigin;
  original: string;
  title: string;
}

interface Fetched {
  png: Uint8Array;
  url: string;
  kind: 'real' | 'logo';
}

const ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
const OK_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function isAcceptedImage(file: { name: string; type: string }): boolean {
  if (OK_TYPES.includes(file.type)) return true;
  return /\.(png|jpe?g|webp)$/i.test(file.name);
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled])';

/**
 * Focus `before` again if it can take focus; otherwise the nearest enabled control in its row, then its panel,
 * then the dialog. (A button such as "Use text label" stays disabled once its action is done.)
 */
export function restoreFocus(before: HTMLElement): void {
  if (before.isConnected && !before.matches(':disabled')) {
    before.focus();
    if (document.activeElement === before) return;
  }
  for (const scope of ['.row', '.panel', '[role="dialog"]']) {
    const target = before.closest(scope)?.querySelector<HTMLElement>(FOCUSABLE);
    if (target) {
      target.focus();
      return;
    }
  }
  // `before` was replaced by a re-render: the open dialog.
  for (const dialog of document.querySelectorAll('[role="dialog"]')) {
    const target = dialog.querySelector<HTMLElement>(FOCUSABLE);
    if (target) {
      target.focus();
      return;
    }
  }
}

export function Editor(p: EditorProps) {
  const { services } = useUi();
  const { store, render, exporter, art, ingest } = services;
  const { view } = p;
  const facts = useFacts(view);
  const [crop, setCrop] = useState<CropState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [fetchNote, setFetchNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'replace' | 'reset'>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => () => fetched && URL.revokeObjectURL(fetched.url), [fetched]);

  // When the crop view closes, its canvas had focus: put focus back on the label controls.
  const labelRow = useRef<HTMLDivElement>(null);
  const wasCropping = useRef(false);
  const refocus = useRef(false);
  useEffect(() => {
    if (wasCropping.current && !crop) refocus.current = true;
    wasCropping.current = !!crop;
    if (!refocus.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      refocus.current = false;
      return;
    }
    const target = labelRow.current?.querySelector<HTMLButtonElement>('button:not([disabled])');
    if (target) {
      refocus.current = false;
      target.focus();
    }
  });

  // Controls are disabled while an action runs, which drops keyboard focus to <body> when the focused one is among
  // them. Remember what had focus and put it back (or on the nearest enabled control) once the action is done.
  const focusBefore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy || !focusBefore.current) return;
    const before = focusBefore.current;
    focusBefore.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    restoreFocus(before);
  }, [busy]);

  const run = async (what: string, fn: () => Promise<void>) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) focusBefore.current = active;
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const choice = currentChoice(view, facts);
  const shared = sharedWith(view, p.all);
  const gba = view.rom.system === 'GBA';
  const automatic = !view.shell;

  // Shell controls stay enabled while an edit is saved (so arrow keys can walk a radio group), so edits are queued
  // and each one is made from the view the previous one produced.
  const latest = useRef(view);
  latest.current = view;
  const shellQueue = useRef<Promise<void>>(Promise.resolve());
  const shellAction = (a: ShellAction) => {
    const step = async () => {
      const current = latest.current;
      const edit = shellEditFor(
        a,
        current,
        facts ?? (await services.render.headerFacts(current.rom.system, current.rom.header)),
      );
      if (!edit) return;
      const views = await store.setShell(p.library, current.rom.key, edit);
      latest.current = views.find((v) => v.rom.id === current.rom.id) ?? current;
      p.onViews(views);
    };
    const next = shellQueue.current.then(() => run('shell', step));
    shellQueue.current = next;
    return next;
  };

  const setLabel = (label: Parameters<typeof store.setLabel>[2], msg: string) =>
    run('label', async () => {
      p.onViews([await store.setLabel(p.library, view.rom.id, label)]);
      p.onStatus(msg);
    });

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (!isAcceptedImage(f)) {
      setError(`${f.name} is not a PNG, JPEG or WebP image.`);
      return;
    }
    await run('upload', async () => {
      const bytes = new Uint8Array(await f.arrayBuffer());
      try {
        await render.decodePreview(bytes, 64);
      } catch {
        throw new Error(`${f.name} is not an image this app can read.`);
      }
      const original = await store.putBlob(bytes, f.type || 'image/png');
      setCrop({
        source: bytes,
        initial: { ...DEFAULT_CROP },
        origin: 'upload',
        original,
        title: `Crop ${f.name}`,
      });
    });
  };

  const startRecrop = () =>
    run('crop', async () => {
      const l = view.label;
      if (l?.kind !== 'art') return;
      const source = await store.getBlob(l.original);
      setCrop({
        source,
        initial: l.crop ?? { ...DEFAULT_CROP },
        origin: l.origin,
        original: l.original,
        title: 'Crop the label',
      });
    });

  const applyCrop = (c: Crop) =>
    run('bake', async () => {
      if (!crop) return;
      const l = view.label;
      // An untouched import or online label keeps its exact bytes (DECISIONS D6).
      if (
        crop.origin !== 'upload' &&
        l?.kind === 'art' &&
        l.original === crop.original &&
        !l.crop &&
        sameCrop(c, DEFAULT_CROP)
      ) {
        setCrop(null);
        return;
      }
      const baked = await render.bakeLabel(crop.source, view.rom.system, c);
      const artRef = await store.putBlob(baked, 'image/png');
      p.onViews([
        await store.setLabel(p.library, view.rom.id, {
          kind: 'art',
          origin: crop.origin,
          original: crop.original,
          crop: c,
          art: artRef,
        }),
      ]);
      setCrop(null);
      p.onStatus(crop.origin === 'upload' ? 'Label replaced.' : 'Label re-cropped.');
    });

  const fetchOnline = () =>
    run('fetch', async () => {
      setFetchNote(null);
      if (fetched) URL.revokeObjectURL(fetched.url);
      setFetched(null);
      const crc = view.rom.crc ?? (await ingest.crcOf(p.library, view.rom.id));
      const got = await art.fetchLabel(p.library, { ...view.rom, crc });
      if (!got) {
        setFetchNote('No online label for this game.');
        return;
      }
      const url = URL.createObjectURL(new Blob([got.png as BlobPart], { type: 'image/png' }));
      setFetched({ png: got.png, url, kind: got.kind });
    });

  const useFetched = () =>
    run('apply', async () => {
      if (!fetched) return;
      const ref = await store.putBlob(fetched.png, 'image/png');
      p.onViews([
        await store.setLabel(p.library, view.rom.id, {
          kind: 'art',
          origin: 'online',
          original: ref,
          art: ref,
        }),
      ]);
      URL.revokeObjectURL(fetched.url);
      setFetched(null);
      setConfirm(null);
      p.onStatus('Online label applied.');
    });

  const download = () =>
    run('download', async () => {
      await exporter.downloadPng(view, p.settings);
      p.onStatus(`Downloaded ${view.rom.stem}.png`);
    });

  const resetCart = () =>
    run('reset', async () => {
      p.onViews(await store.resetCart(p.library, view.rom.id));
      setConfirm(null);
      p.onStatus('Cart reset.');
    });

  const onlineOk = p.art.state === 'ready' || p.art.state === 'untested';
  const preset = view.shell ? presetFor(view.shell.colour, view.shell.finish) : undefined;
  const shellName = automatic
    ? 'Automatic (from the header)'
    : preset
      ? preset.name
      : `Custom #${choice.colour}`;
  const hasLabelEdit = view.labelSource === 'edited' || view.labelSource === 'online';

  return (
    <>
      <Dialog
        title={view.rom.stem}
        description={`${view.rom.system} · ${view.rom.path}`}
        onClose={() => (crop ? setCrop(null) : p.onClose())}
        class="dialog-editor"
      >
        <div class="editor">
          <div class="editor-preview">
            {crop ? (
              <CropEditor
                key={crop.original}
                source={crop.source}
                system={view.rom.system}
                initial={crop.initial}
                title={crop.title}
                busy={busy === 'bake'}
                onApply={applyCrop}
                onCancel={() => setCrop(null)}
              />
            ) : (
              <Preview view={view} settings={p.settings} />
            )}
          </div>
          <div class="editor-side">
            <p class="sources">
              <span class={`badge sys sys-${view.rom.system}`}>{view.rom.system}</span>
              <span class={`badge src src-${view.shellSource}`}>Shell: {SOURCE_TEXT[view.shellSource]}</span>
              <span class={`badge src src-${view.labelSource}`}>Label: {SOURCE_TEXT[view.labelSource]}</span>
              {view.rom.headerWarning && <span class="badge warn">Header: {view.rom.headerWarning}</span>}
            </p>
            {error && (
              <p class="banner error" role="alert">
                {error}
              </p>
            )}

            <section class="panel" aria-labelledby="shell-h">
              <h3 id="shell-h">Shell</h3>
              {!view.shellEditable ? (
                <p class="note" id="shell-locked">
                  {KEY_NOT_OK}
                </p>
              ) : (
                <>
                  <p class="current">
                    <span class="chip-dot" style={{ background: `#${choice.colour}` }} aria-hidden="true" />
                    {shellName} · {choice.finish}
                    {!gba && ` · ${choice.outline}`}
                  </p>
                  {shared.length > 0 && (
                    <p class="note">
                      Shared with {shared.map((s) => `${s.rom.stem} (${s.rom.system})`).join(', ')}:
                      cart_shell.txt has one line per name, so a shell change applies to both.
                    </p>
                  )}
                </>
              )}
              <fieldset
                class="shell-fields"
                disabled={!view.shellEditable}
                aria-describedby={view.shellEditable ? undefined : 'shell-locked'}
              >
                <legend class="sr-only">Shell options</legend>
                {!gba && (
                  <Segmented
                    label="Shape"
                    value={view.shell?.outline ?? 'auto'}
                    options={outlineOptions(facts?.autoShape)}
                    onChange={(outline) => shellAction({ type: 'outline', outline })}
                  />
                )}
                <div class="field">
                  <span class="field-label" id="colour-l">
                    Colour
                  </span>
                  <Palette
                    colour={choice.colour}
                    finish={choice.finish}
                    automatic={automatic}
                    disabled={!view.shellEditable}
                    automaticLabel={
                      gba || choice.outline === 'auto'
                        ? 'Automatic (from the header)'
                        : 'Automatic colour (keeps the shape)'
                    }
                    onAutomatic={() => shellAction({ type: 'automatic' })}
                    onPreset={(colour, finish) => shellAction({ type: 'preset', colour, finish })}
                  />
                  <ColourField
                    colour={choice.colour}
                    disabled={!view.shellEditable}
                    onColour={(colour) => shellAction({ type: 'colour', colour })}
                  />
                </div>
                <Segmented
                  label="Finish"
                  value={choice.finish}
                  options={FINISHES}
                  onChange={(finish) => shellAction({ type: 'finish', finish })}
                />
                <div class="row">
                  <button
                    type="button"
                    onClick={() => shellAction({ type: 'default' })}
                    disabled={automatic && view.shellSource !== 'imported'}
                  >
                    Default shell
                  </button>
                  {view.shellSource === 'edited' && (
                    <button
                      type="button"
                      onClick={() =>
                        run('shell', async () =>
                          p.onViews(await store.setShell(p.library, view.rom.key, undefined)),
                        )
                      }
                    >
                      Undo shell edits
                    </button>
                  )}
                </div>
              </fieldset>
            </section>

            <section class="panel" aria-labelledby="label-h">
              <h3 id="label-h">Label</h3>
              <p class="current">{labelSummary(view.label)}</p>
              <div class="row wrap" ref={labelRow}>
                <input
                  ref={file}
                  type="file"
                  accept={ACCEPT}
                  class="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const input = e.currentTarget as HTMLInputElement;
                    void onFile(input.files?.[0]);
                    input.value = '';
                  }}
                />
                <button type="button" onClick={() => file.current?.click()} disabled={!!busy || !!crop}>
                  Replace image…
                </button>
                <button
                  type="button"
                  onClick={startRecrop}
                  disabled={view.label?.kind !== 'art' || !!busy || !!crop}
                >
                  Crop…
                </button>
                <button type="button" onClick={fetchOnline} disabled={!onlineOk || !!busy || !!crop}>
                  {busy === 'fetch' ? 'Fetching…' : 'Fetch online'}
                </button>
                <button
                  type="button"
                  onClick={() => setLabel({ kind: 'text' }, 'Using the text label.')}
                  disabled={!!busy || view.label?.kind === 'text'}
                >
                  Use text label
                </button>
                <button
                  type="button"
                  onClick={() => setLabel({ kind: 'none' }, 'Label cleared.')}
                  disabled={!!busy || view.label?.kind === 'none'}
                >
                  Clear label
                </button>
                {hasLabelEdit && (
                  <button type="button" onClick={() => setLabel(undefined, 'Label reset.')} disabled={!!busy}>
                    {view.hasImportedLabel ? 'Reset to imported' : 'Reset label'}
                  </button>
                )}
              </div>
              {hasLabelEdit && !view.hasImportedLabel && (
                <p class="hint">
                  The card has no label file for this cart: Reset label goes back to the text label.
                </p>
              )}
              {!onlineOk && (
                <p class="hint">
                  {artLine(p.art)}{' '}
                  <button type="button" class="link" onClick={p.onOpenSettings}>
                    Settings
                  </button>
                </p>
              )}
              {fetchNote && <p role="status">{fetchNote}</p>}
              {fetched && (
                <div class="fetched" role="group" aria-label="Online label">
                  <img
                    src={fetched.url}
                    alt={`Online ${fetched.kind === 'real' ? 'label' : 'logo label'} for ${view.rom.stem}`}
                  />
                  {needsReplaceConfirm(view.label) && (
                    <p class="note">
                      This would replace{' '}
                      {view.label?.kind === 'art' && view.label.origin === 'upload'
                        ? 'your own image'
                        : "the SD card's label"}
                      .
                    </p>
                  )}
                  <div class="row">
                    <button type="button" onClick={() => setFetched(null)}>
                      Discard
                    </button>
                    <button
                      type="button"
                      class="primary"
                      onClick={() =>
                        needsReplaceConfirm(view.label) ? setConfirm('replace') : void useFetched()
                      }
                    >
                      Use this label
                    </button>
                  </div>
                </div>
              )}
            </section>

            <div class="row editor-actions">
              <button
                type="button"
                onClick={() => setConfirm('reset')}
                disabled={
                  !!busy ||
                  (view.shellSource !== 'edited' &&
                    view.labelSource !== 'edited' &&
                    view.labelSource !== 'online')
                }
              >
                Reset this cart
              </button>
              <button type="button" class="primary" onClick={download} disabled={!!busy}>
                {busy === 'download' ? 'Downloading…' : 'Download PNG'}
              </button>
            </div>
          </div>
        </div>
      </Dialog>
      {confirm === 'replace' && (
        <ConfirmDialog
          title="Replace your label?"
          message={
            <p>
              {view.label?.kind === 'art' && view.label.origin === 'upload'
                ? 'This cart uses an image you chose.'
                : 'This cart uses the label from your SD card.'}{' '}
              Replace it with the online label? You can get the{' '}
              {view.label?.kind === 'art' && view.label.origin === 'upload'
                ? 'image back by choosing it again'
                : 'SD card label back with "Reset to imported"'}
              .
            </p>
          }
          confirm="Replace"
          onConfirm={() => void useFetched()}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === 'reset' && (
        <ConfirmDialog
          title="Reset this cart?"
          message={
            <p>
              Remove every edit to {view.rom.stem}: its shell goes back to the imported or default shell and
              its label to the imported or text label.
            </p>
          }
          confirm="Reset cart"
          danger
          onConfirm={() => void resetCart()}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
