// The app shell: start screen, ingest, then the library (toolbar, bulk bar, virtualised grid) and its dialogs.
// State lives here as plain hooks (no state library); services come in as props so tests and Phase 3 can swap them.

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ArtStatus, IngestEvent, Services } from '../services';
import type { LibraryRecord } from '../store/schema';
import type { CartView, Settings, SkippedFile } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { BulkBar } from './BulkBar';
import { ConfirmDialog, Dialog } from './Dialog';
import { Editor } from './Editor';
import { Grid } from './Grid';
import {
  ErrorBanner,
  ProgressDialog,
  RomsFolderNotice,
  SkippedNotice,
  type ErrorAction,
  type TaskResult,
  type TaskState,
} from './Notices';
import { SettingsDialog } from './SettingsDialog';
import {
  FolderInput,
  IngestView,
  ProgressBar,
  StartScreen,
  pickFolder,
  type IngestProgress,
} from './StartScreen';
import { Toolbar } from './Toolbar';
import { ART_OFF, artLine } from './artText';
import { Ctx, FactsCache, type UiContext } from './context';
import {
  describeError,
  EMPTY_PICK_TEXT,
  NOTHING_DROPPED_TEXT,
  noMatchText,
  noRomsText,
  rendererUnavailableText,
  reopenDeniedText,
  reopenFailedText,
  storageUnavailableText,
} from './errors';
import { DEFAULT_FILTER, type FilterState, visibleViews } from './filter';
import { type ShellAction, mergeViews, shellEditFor } from './labels';
import {
  EMPTY_SELECTION,
  type Selection,
  hiddenCount,
  prune,
  selectAll,
  selectFiltered,
  selectNone,
  selectRange,
  toggle,
} from './selection';
import { ThumbnailCache } from './thumbnails';

type Phase = 'start' | 'ingesting' | 'library';

/** What was last opened, for Retry: picked files, a handle, a library to reopen, or dropped entries. */
type Opened = File[] | FileSystemDirectoryHandle | string | { dropped: FileSystemEntry[] };

/** The parts of a dropped item we read; `getAsFileSystemHandle` is Chromium-only and not in TypeScript's DOM lib. */
interface DropItem {
  kind: string;
  webkitGetAsEntry(): FileSystemEntry | null;
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}

const isFileDrag = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export function App({ services }: { services: Services }) {
  const ui = useMemo<UiContext>(
    () => ({
      services,
      thumbs: new ThumbnailCache(services.render, services.store),
      facts: new FactsCache(services),
    }),
    [services],
  );
  const { store, ingest, exporter, art } = services;

  const [phase, setPhase] = useState<Phase>('start');
  const [last, setLast] = useState<LibraryRecord | undefined>();
  const [opening, setOpening] = useState('');
  const [progress, setProgress] = useState<IngestProgress | null>(null);
  const [crcProgress, setCrcProgress] = useState<IngestProgress | null>(null);
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const [views, setViews] = useState<CartView[]>([]);
  const [skipped, setSkipped] = useState<SkippedFile[]>([]);
  const [unpaired, setUnpaired] = useState<string[]>([]);
  /** The opened folder was the card's `Roms/` itself (its name); its `Labels/` sits beside it, unread. */
  const [romsFolder, setRomsFolder] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [error, setError] = useState<{ message: string; retry?: () => void; action?: ErrorAction } | null>(
    null,
  );
  /** IndexedDB failed at start-up: nothing can be opened or saved (e.g. some private windows, a full disk). */
  const [storageError, setStorageError] = useState<string | null>(null);
  /** The renderer didn't start: no thumbnails, previews or downloads. */
  const [renderError, setRenderError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterState>(DEFAULT_FILTER);
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [focusIndex, setFocusIndex] = useState(0);
  const [editorId, setEditorId] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | 'reset-all' | 'labels'>(null);
  const [task, setTask] = useState<TaskState | null>(null);
  const [artStatus, setArtStatus] = useState<ArtStatus>(art.status());
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const opened = useRef<Opened | null>(null);

  useEffect(() => {
    const failed = (e: unknown) => setStorageError(storageUnavailableText(e));
    void store.getSettings().then(setSettings, failed);
    void store.lastLibrary().then(setLast, failed);
    return art.subscribe(setArtStatus);
  }, [services]);

  // The start or progress screen that held focus is gone once the library shows: hand focus to the grid (or the
  // empty state) instead of leaving it on the page. Only until anything else takes focus: a later fall to <body>
  // (e.g. while a dialog hands focus back) is not ours to fix.
  useEffect(() => {
    if (phase !== 'library') return;
    let tries = 0;
    let frame = 0;
    let moved = false;
    const onFocus = () => {
      moved = true;
    };
    document.addEventListener('focusin', onFocus);
    const settle = () => {
      const a = document.activeElement;
      if (moved || (a && a !== document.body)) return;
      const target = document.querySelector<HTMLElement>(
        '.library [role="gridcell"][tabindex="0"], .library .empty button',
      );
      if (target) target.focus();
      else if (++tries < 30) frame = requestAnimationFrame(settle);
    };
    settle();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', onFocus);
    };
  }, [phase]);

  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(''), 5000);
    return () => clearTimeout(t);
  }, [status]);

  const visible = useMemo(() => visibleViews(views, filter), [views, filter]);
  const visibleIds = useMemo(() => visible.map((v) => v.rom.id), [visible]);
  const allIds = useMemo(() => views.map((v) => v.rom.id), [views]);
  const selectedViews = useMemo(() => views.filter((v) => selection.ids.has(v.rom.id)), [views, selection]);
  const editorView = editorId ? views.find((v) => v.rom.id === editorId) : undefined;

  useEffect(() => {
    if (focusIndex >= visible.length) setFocusIndex(Math.max(0, visible.length - 1));
  }, [visible.length]);

  const update = useCallback((updated: CartView[]) => setViews((vs) => mergeViews(vs, updated)), []);

  // Check the renderer once a library with carts shows, so a renderer that didn't load (its WebAssembly blocked
  // or missing) is reported once, plainly, rather than only as "No preview" on every card. `headerFacts` is the
  // cheapest call and can't fail for a GBA header once the engine is up.
  const hasCarts = phase === 'library' && views.length > 0;
  useEffect(() => {
    if (!hasCarts) return;
    let live = true;
    services.render.headerFacts('GBA', new Uint8Array(0)).then(
      () => live && setRenderError(null),
      (e: unknown) => live && setRenderError(rendererUnavailableText(e)),
    );
    return () => {
      live = false;
    };
  }, [hasCarts, services]);

  // ------------------------------------------------------------------ opening a folder

  const onEvent = useCallback(
    (e: IngestEvent) => {
      switch (e.type) {
        case 'progress':
          if (e.phase === 'crc') setCrcProgress(e);
          else setProgress(e);
          break;
        case 'ready':
          void store.load(e.library).then(
            (snap) => {
              setLibraryId(e.library);
              setViews(snap.views);
              setSkipped(e.skipped);
              setRomsFolder(e.romsFolder ? e.library : null);
              setUnpaired(snap.library.unpairedLabels ?? []);
              setSelection(EMPTY_SELECTION);
              setFocusIndex(0);
              setPhase('library');
              setLast(snap.library);
              setStatus(`Opened ${e.library}: ${plural(e.carts, 'cart')}.`);
            },
            (err: unknown) => {
              // Without this the progress screen stayed up for good.
              setPhase((p) => (p === 'ingesting' ? 'start' : p));
              setError({ message: `${e.library} was read but couldn't be loaded. ${describeError(err)}` });
            },
          );
          break;
        case 'crc': {
          const crcs = new Map(e.items.map((i) => [i.id, i.crc]));
          setViews((vs) =>
            vs.map((v) => (crcs.has(v.rom.id) ? { ...v, rom: { ...v.rom, crc: crcs.get(v.rom.id) } } : v)),
          );
          break;
        }
        case 'done':
          setCrcProgress(null);
          break;
        case 'error':
          setError({ message: describeError(e.message) });
          break;
        case 'layout':
          break;
      }
    },
    [store],
  );

  const startOpen = async (name: string, run: () => Promise<unknown>, reopening = false) => {
    setOpening(name);
    setProgress(null);
    setCrcProgress(null);
    setError(null);
    setEditorId(null);
    setPhase('ingesting');
    const back = () => setPhase((p) => (p === 'ingesting' ? (libraryId ? 'library' : 'start') : p));
    try {
      const ok = await run();
      if (ok === false) {
        // Permission refused, or no stored handle: asking again gives the same answer, so offer the picker.
        back();
        setError({ message: reopenDeniedText(name), action: chooseAgain });
      }
    } catch (e) {
      back();
      setError(
        reopening
          ? { message: reopenFailedText(name, e), action: chooseAgain, retry: () => void retryOpen() }
          : { message: describeError(e), retry: () => void retryOpen() },
      );
    }
  };

  const openFiles = (files: File[]) => {
    if (files.length === 0) {
      setError({ message: EMPTY_PICK_TEXT });
      return;
    }
    opened.current = files;
    const name = (files[0]?.webkitRelativePath || files[0]?.name || 'ROMs').split('/')[0] ?? 'ROMs';
    void startOpen(name, () => ingest.open(files, onEvent));
  };
  const openHandle = (h: FileSystemDirectoryHandle) => {
    opened.current = h;
    void startOpen(h.name, () => ingest.open(h, onEvent));
  };
  const openDropped = (entries: FileSystemEntry[]) => {
    opened.current = { dropped: entries };
    const only = entries.length === 1 ? entries[0] : undefined;
    void startOpen(only?.isDirectory ? only.name : 'the dropped items', () =>
      ingest.openDropped(entries, onEvent),
    );
  };
  const reopen = (id: string) => {
    opened.current = id;
    void startOpen(id, () => ingest.reopen(id, onEvent), true);
  };
  const retryOpen = () => {
    const o = opened.current;
    if (typeof o === 'string') reopen(o);
    else if (Array.isArray(o)) openFiles(o);
    else if (o && 'dropped' in o) openDropped(o.dropped);
    else if (o) openHandle(o);
  };

  // ------------------------------------------------------------------ dropping a folder (DECISIONS D17)

  const canDrop = phase !== 'ingesting' && !storageError && !editorId && !settingsOpen && !confirm && !task;
  const onDragEnter = (e: DragEvent) => {
    if (!isFileDrag(e) || !canDrop) return;
    dragDepth.current++;
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDragOver = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    // Without this the browser opens the dropped file itself, leaving the app.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = canDrop ? 'copy' : 'none';
  };
  const onDrop = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (!canDrop) return;
    // Both must be asked for now: the items are emptied once this event returns.
    const items = [...(e.dataTransfer?.items ?? [])].filter(
      (i) => i.kind === 'file',
    ) as unknown as DropItem[];
    const handle = items.length === 1 ? items[0]!.getAsFileSystemHandle?.() : undefined;
    const entries = items.map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => x !== null);
    void (async () => {
      // A folder handle (Chromium) can be reopened later; entries are read the same way in every browser.
      const h = await handle?.catch(() => null);
      if (h?.kind === 'directory') openHandle(h as FileSystemDirectoryHandle);
      else if (entries.length) openDropped(entries);
      else setError({ message: NOTHING_DROPPED_TEXT });
    })();
  };
  const openAnother = () => void pickFolder(ingest.canPickDirectory, folderInput.current, openHandle);
  const chooseAgain: ErrorAction = {
    label: 'Choose the folder…',
    run: () => {
      setError(null);
      openAnother();
    },
  };

  // ------------------------------------------------------------------ selection

  const onPointerSelect = useCallback(
    (index: number, mode: 'toggle' | 'range') => {
      const id = visibleIds[index];
      if (!id) return;
      setSelection((s) => (mode === 'range' ? selectRange(s, visibleIds, id) : toggle(s, id)));
    },
    [visibleIds],
  );
  const onKeySelect = useCallback(
    (a: { type: 'toggle' | 'range'; index: number } | { type: 'extend'; from: number; to: number }) => {
      if (a.type === 'extend') {
        const from = visibleIds[a.from];
        const to = visibleIds[a.to];
        if (!from || !to) return;
        setSelection((s) => {
          const anchored =
            s.anchor && visibleIds.includes(s.anchor) ? s : { ids: new Set([...s.ids, from]), anchor: from };
          return selectRange(anchored, visibleIds, to);
        });
        return;
      }
      const id = visibleIds[a.index];
      if (!id) return;
      setSelection((s) => (a.type === 'range' ? selectRange(s, visibleIds, id) : toggle(s, id)));
    },
    [visibleIds],
  );
  const onOpen = useCallback((index: number) => setEditorId(visibleIds[index] ?? null), [visibleIds]);
  const onSelectAllVisible = useCallback(() => setSelection(selectFiltered(visibleIds)), [visibleIds]);
  const onSelectNone = useCallback(() => setSelection(selectNone()), []);

  useEffect(() => setSelection((s) => prune(s, new Set(allIds))), [allIds]);

  // ------------------------------------------------------------------ tasks with progress

  const runTask = async (
    title: string,
    fn: (
      onProgress: (p: { done: number; total: number }) => void,
      signal: AbortSignal,
    ) => Promise<TaskResult>,
    note?: TaskState['note'],
    /** What a failure means for this task, e.g. that nothing was saved. */
    failed: { heading: string; line: string } = { heading: 'Something went wrong.', line: '' },
  ) => {
    const ctl = new AbortController();
    abort.current = ctl;
    setTask({ title, done: 0, total: 0, note });
    try {
      const result = await fn(
        (p) => setTask((t) => (t && !t.result ? { ...t, done: p.done, total: p.total } : t)),
        ctl.signal,
      );
      // The result dialog announces the heading; a toast as well would read it twice.
      setTask((t) => (t ? { ...t, result } : t));
    } catch (e) {
      const result: TaskResult = isAbort(e)
        ? { heading: 'Cancelled.', lines: [] }
        : {
            heading: failed.heading,
            lines: [describeError(e), failed.line].filter(Boolean),
            error: true,
          };
      setTask((t) => (t ? { ...t, result } : t));
    } finally {
      abort.current = null;
    }
  };

  const reportLines = (r: { skipped: { id: string; reason: string }[]; warnings: string[] }) => [
    ...r.skipped.map((s) => `Skipped ${s.id}: ${s.reason}`),
    ...r.warnings,
  ];

  /** An export stops at its first error and the partial file is thrown away (export/client.ts `finish`). */
  const zipFailed = {
    heading: "The zip wasn't saved.",
    line: 'It stopped part-way, and the part already written was discarded. Fix the problem above, then export again.',
  };

  const downloadSelected = () =>
    void runTask(
      `Downloading ${plural(selectedViews.length, 'PNG')}`,
      async (onProgress, signal) => {
        const r = await exporter.downloadImages(selectedViews, settings, onProgress, signal);
        return { heading: `Saved ${plural(r.written, 'image')} in one zip.`, lines: reportLines(r) };
      },
      undefined,
      zipFailed,
    );

  const exportLabels = () => {
    if (!libraryId) return;
    setConfirm(null);
    void runTask(
      'Exporting Labels/',
      async (onProgress, signal) => {
        const r = await exporter.downloadLabels(libraryId, onProgress, signal);
        return {
          heading: `Labels zip saved with ${plural(r.written, 'file')}. Merge it into the card's Labels/ folder.`,
          lines: reportLines(r),
        };
      },
      <p class="note">Merge the zip into the card's Labels/ folder; don't replace the folder.</p>,
      { ...zipFailed, heading: "The Labels/ zip wasn't saved." },
    );
  };

  const fetchMissing = () => {
    if (!libraryId) return;
    const lib = libraryId;
    void runTask(
      `Fetching labels for ${plural(selectedViews.length, 'cart')}`,
      async (onProgress, signal) => {
        const r = await art.fetchMissing(lib, selectedViews, onProgress, signal);
        const snap = await store.load(lib);
        setViews(snap.views);
        const lines = [
          r.missed && `${plural(r.missed, 'game')} had no online label.`,
          r.skipped && `${plural(r.skipped, 'cart')} kept their own label (SD card or your image).`,
          r.lost && `Stopped: ${r.lost}`,
        ].filter((x): x is string => !!x);
        return { heading: `Applied ${plural(r.applied, 'online label')}.`, lines, error: !!r.lost };
      },
      undefined,
      {
        heading: 'Fetching labels stopped.',
        line: 'Labels applied before the error are kept; run it again to fetch the rest.',
      },
    );
  };

  // ------------------------------------------------------------------ bulk shell

  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkShell = async (action: ShellAction) => {
    if (!libraryId) return;
    setBulkBusy(true);
    try {
      const groups = new Map<
        string,
        { edit: NonNullable<ReturnType<typeof shellEditFor>>; keys: string[] }
      >();
      const seen = new Set<string>();
      let locked = 0;
      let noShape = 0;
      for (const v of selectedViews) {
        if (!v.shellEditable) {
          locked++;
          continue;
        }
        if (action.type === 'outline' && v.rom.system === 'GBA') {
          noShape++;
          continue;
        }
        if (seen.has(v.rom.key)) continue;
        const edit = shellEditFor(action, v, await ui.facts.load(v));
        if (!edit) continue;
        seen.add(v.rom.key);
        const k = JSON.stringify(edit);
        const g = groups.get(k);
        if (g) g.keys.push(v.rom.key);
        else groups.set(k, { edit, keys: [v.rom.key] });
      }
      const updated: CartView[] = [];
      for (const g of groups.values()) updated.push(...(await store.setShells(libraryId, g.keys, g.edit)));
      update(updated);
      const extra = [
        locked && `${plural(locked, 'cart')} can't have a shell line`,
        noShape && `${plural(noShape, 'GBA cart')} have one shape`,
      ]
        .filter(Boolean)
        .join('; ');
      setStatus(`Shell changed for ${plural(updated.length, 'cart')}.${extra ? ` Skipped: ${extra}.` : ''}`);
    } catch (e) {
      setError({ message: `The shell change wasn't saved for every cart. ${describeError(e)}` });
    } finally {
      setBulkBusy(false);
    }
  };

  // ------------------------------------------------------------------ settings and reset

  const saveSettings = async (s: Settings) => {
    const hostChanged = s.artHost !== settings.artHost;
    await store.saveSettings(s);
    setSettings(s);
    setStatus('Settings saved.');
    if (hostChanged) {
      art.setHost(s.artHost);
      if (s.artHost) void art.test(s.artHost).catch(() => undefined);
    }
  };

  const resetAll = async () => {
    if (!libraryId) return;
    setConfirm(null);
    try {
      const snap = await store.resetAll(libraryId);
      setViews(snap.views);
      setStatus('Every edit was removed.');
    } catch (e) {
      setError({ message: `The carts weren't reset. ${describeError(e)}` });
    }
  };

  // ------------------------------------------------------------------ render

  const reload: ErrorAction = { label: 'Reload the page', run: () => location.reload() };
  const onlineOk = artStatus.state === 'ready' || artStatus.state === 'untested';
  const noRoms = noRomsText(skipped);
  const shaped = selectedViews.filter((v) => v.rom.system !== 'GBA').length;
  const locked = selectedViews.filter((v) => !v.shellEditable).length;
  const hidden = hiddenCount(selection, visibleIds);

  return (
    <Ctx.Provider value={ui}>
      <div
        id="main-content"
        class={`app phase-${phase}`}
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {dragging && (
          <div class="drop-overlay" aria-hidden="true">
            <p>Drop the folder to open it</p>
          </div>
        )}
        <header class="app-head">
          <h1>slot cart art</h1>
          {phase === 'library' && libraryId && (
            <>
              <span class="library-name" title="The opened folder">
                {libraryId}
              </span>
              {crcProgress && (
                <ProgressBar phase="Checking files" done={crcProgress.done} total={crcProgress.total} />
              )}
              <nav class="head-actions" aria-label="Library">
                <button type="button" onClick={openAnother}>
                  Open another folder
                </button>
                <button type="button" onClick={() => setConfirm('labels')}>
                  Export Labels/ zip…
                </button>
                <button type="button" class="danger-quiet" onClick={() => setConfirm('reset-all')}>
                  Reset all…
                </button>
                <button type="button" onClick={() => setSettingsOpen(true)}>
                  Settings
                </button>
              </nav>
            </>
          )}
          {phase !== 'library' && (
            <nav class="head-actions" aria-label="App">
              <button type="button" onClick={() => setSettingsOpen(true)}>
                Settings
              </button>
            </nav>
          )}
          <FolderInput onFiles={openFiles} inputRef={folderInput} />
        </header>

        {storageError && <ErrorBanner message={storageError} action={reload} />}
        {renderError && phase === 'library' && <ErrorBanner message={renderError} action={reload} />}
        {error && (
          <ErrorBanner
            message={error.message}
            onRetry={error.retry}
            action={error.action}
            onDismiss={() => setError(null)}
          />
        )}

        <main class="app-main">
          {phase === 'start' && (
            <StartScreen
              canPickDirectory={ingest.canPickDirectory}
              last={last}
              onFiles={openFiles}
              onHandle={openHandle}
              onReopen={reopen}
            />
          )}
          {phase === 'ingesting' && <IngestView name={opening} progress={progress} />}
          {phase === 'library' && (
            <div class="library">
              {romsFolder && <RomsFolderNotice folder={romsFolder} onDismiss={() => setRomsFolder(null)} />}
              <SkippedNotice
                skipped={skipped}
                unpaired={unpaired}
                onDismiss={() => {
                  setSkipped([]);
                  setUnpaired([]);
                }}
              />
              {views.length === 0 ? (
                <section class="empty">
                  <h2>
                    {noRoms.heading} in {libraryId}
                  </h2>
                  {noRoms.lines.map((l) => (
                    <p key={l}>{l}</p>
                  ))}
                  <p>
                    Choose the SD card's root (the folder with <code>Roms/</code> in it), or a folder holding{' '}
                    <code>GBA/</code>, <code>GB/</code> or <code>GBC/</code> folders of <code>.gba</code>,{' '}
                    <code>.gb</code> and <code>.gbc</code> files.
                  </p>
                  <button type="button" class="primary" onClick={openAnother}>
                    Choose another folder
                  </button>
                </section>
              ) : (
                <>
                  <Toolbar
                    views={views}
                    visible={visible.length}
                    filter={filter}
                    onFilter={setFilter}
                    selected={selection.ids.size}
                    hidden={hidden}
                    onSelectAll={() => setSelection(selectAll(allIds))}
                    onSelectFiltered={onSelectAllVisible}
                    onSelectNone={onSelectNone}
                  />
                  {selection.ids.size > 0 && (
                    <BulkBar
                      count={selection.ids.size}
                      shaped={shaped}
                      locked={locked}
                      busy={bulkBusy || !!task}
                      onlineOk={onlineOk}
                      onlineHint={artLine(artStatus)}
                      onShell={(a) => void bulkShell(a)}
                      onFetchMissing={fetchMissing}
                      onDownload={downloadSelected}
                      onClear={onSelectNone}
                    />
                  )}
                  {visible.length === 0 ? (
                    <section class="empty">
                      <p>{noMatchText(filter)}</p>
                      <button
                        type="button"
                        onClick={() => setFilter({ ...DEFAULT_FILTER, sort: filter.sort })}
                      >
                        Clear the filter
                      </button>
                    </section>
                  ) : (
                    <Grid
                      views={visible}
                      selection={selection}
                      focusIndex={focusIndex}
                      onFocusIndex={setFocusIndex}
                      onPointerSelect={onPointerSelect}
                      onKeySelect={onKeySelect}
                      onSelectAll={onSelectAllVisible}
                      onSelectNone={onSelectNone}
                      onOpen={onOpen}
                    />
                  )}
                  <p class="grid-help hint">
                    Click or Space selects, Shift selects a range, Enter or double-click edits.{' '}
                    {artStatus.state === 'off' ? ART_OFF : ''}
                  </p>
                </>
              )}
            </div>
          )}
        </main>
      </div>
      {/* Outside #main-content, which is inert while a dialog is open: the editor's messages are read too. */}
      <div class="toast" role="status" aria-live="polite">
        {status}
      </div>

      {editorView && libraryId && (
        <Editor
          view={editorView}
          all={views}
          library={libraryId}
          settings={settings}
          art={artStatus}
          onClose={() => setEditorId(null)}
          onViews={update}
          onStatus={setStatus}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          art={art}
          status={artStatus}
          onSave={saveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {confirm === 'labels' && (
        <Dialog title="Export the Labels/ folder" onClose={() => setConfirm(null)} class="dialog-small">
          <p>
            A zip of <code>Labels/</code> in slot's format: every image label (the SD card's, yours and online
            ones) as <code>Labels/GBA</code>, <code>GB</code> and <code>GBC</code> PNGs, and{' '}
            <code>Labels/cart_shell.txt</code> with the card's shell lines and your edits.
          </p>
          <p class="note">
            <strong>Merge, don't replace.</strong> Unzip it and copy its contents into the card's{' '}
            <code>Labels/</code> folder, keeping the files already there. Carts with a text label or no label
            have no file in the zip.
          </p>
          <div class="dialog-actions">
            <button type="button" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button type="button" class="primary" onClick={exportLabels} data-autofocus>
              Export zip
            </button>
          </div>
        </Dialog>
      )}
      {confirm === 'reset-all' && (
        <ConfirmDialog
          title="Reset every cart?"
          message={
            <p>
              Remove every shell and label edit in {libraryId}. Carts go back to the labels and shells
              imported from the SD card, or the defaults. This can't be undone.
            </p>
          }
          confirm="Reset all"
          danger
          onConfirm={() => void resetAll()}
          onCancel={() => setConfirm(null)}
        />
      )}
      {task && (
        <ProgressDialog task={task} onCancel={() => abort.current?.abort()} onClose={() => setTask(null)} />
      )}
    </Ctx.Provider>
  );
}
