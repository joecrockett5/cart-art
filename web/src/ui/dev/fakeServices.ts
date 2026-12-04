// In-memory fakes of the services track C builds against (web/src/services.ts). Phase 3 replaces them with the
// real modules in `createServices()` (web/src/ui/services.ts). They follow the contracts' rules (view derivation,
// layering, never overwriting a user's label in bulk) closely enough to exercise every UI path.

import type { LibraryId, LibraryRecord } from '../../store/schema';
import type {
  ArtApi,
  ArtStatus,
  ExportApi,
  ExportProgress,
  FetchedLabel,
  IngestApi,
  IngestEvent,
  LibrarySnapshot,
  Services,
  StoreApi,
} from '../../services';
import type {
  BlobRef,
  CartView,
  LabelState,
  RomInfo,
  Settings,
  ShellChoice,
  ShellEdit,
  SkippedFile,
} from '../../types';
import { DEFAULT_SETTINGS } from '../../types';
import { keyOk, layered } from '../../format/cartShell';
import { createFakeRender, makeLabelPng } from './fakeRender';
import { IMPORTED_LABEL_STEMS, SYSTEM_SHELLS, USER_SHELLS, fakeCrc, makeRoms } from './fakeData';

export interface FakeOptions {
  /** Number of carts in the generated library (default: the ~40 seeds). */
  carts?: number;
  /** Pretend a library was opened before, with a stored handle ("Reopen <name>"). */
  remembered?: boolean;
  /** Milliseconds per simulated step. */
  stepMs?: number;
  /** Simulate `showDirectoryPicker` support. Default: whatever the browser has. */
  canPickDirectory?: boolean;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function hashOf(bytes: Uint8Array): string {
  // FNV-1a ×2, hex: stands in for SHA-256 in the fakes.
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const x of bytes) {
    a = Math.imul(a ^ x, 0x01000193) >>> 0;
    b = Math.imul(b ^ x, 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}${bytes.length.toString(16)}`;
}

interface FakeLibrary {
  record: LibraryRecord;
  roms: RomInfo[];
  importedLabels: Map<string, BlobRef>;
  importedShells: Map<string, ShellChoice>;
  shellEdits: Map<string, ShellEdit>;
  labelEdits: Map<string, LabelState>;
}

export class FakeStore implements StoreApi {
  readonly libraries = new Map<LibraryId, FakeLibrary>();
  private blobs = new Map<BlobRef, { bytes: Uint8Array; type: string }>();
  /** Lazily generated label art (generated on first read). */
  private generated = new Map<BlobRef, () => Promise<Uint8Array>>();
  private settings: Settings = { ...DEFAULT_SETTINGS };
  last: LibraryId | undefined;

  constructor(private readonly opts: FakeOptions = {}) {}

  /** Build a library from generated ROMs, as ingest would. */
  createLibrary(id: LibraryId, handle?: unknown): FakeLibrary {
    const roms = makeRoms(this.opts.carts);
    const importedLabels = new Map<string, BlobRef>();
    for (const r of roms) {
      if (IMPORTED_LABEL_STEMS.has(r.stem)) {
        const ref = `fake-sd:${r.id}`;
        this.generated.set(ref, () => makeLabelPng(r.id, r.system, 'SD LABEL'));
        importedLabels.set(r.id, ref);
      }
    }
    const skipped: SkippedFile[] = [
      { path: 'Roms/GBA/Pokemon - Fire Red (USA).zip', reason: 'zipped' },
      { path: 'Roms/GB/Tetris Collection.7z', reason: 'zipped' },
      { path: 'Roms/GBA/readme.txt', reason: 'unknown-extension' },
      { path: 'Roms/GBA/Imgs/Advance Wars (USA) (Rev 1).png', reason: 'unknown-extension' },
      { path: 'Roms/GBC/Shantae (USA).GBC', reason: 'duplicate' },
    ];
    const lib: FakeLibrary = {
      record: {
        id,
        layout: 'onion',
        openedAt: Date.now(),
        userShells: USER_SHELLS,
        systemShells: SYSTEM_SHELLS,
        skipped,
        ...(handle !== undefined ? { hasHandle: true } : {}),
      },
      roms,
      importedLabels,
      importedShells: layered(SYSTEM_SHELLS, USER_SHELLS),
      shellEdits: new Map(),
      labelEdits: new Map(),
    };
    // A few edits already made, so every badge shows.
    const find = (stem: string) => roms.find((r) => r.stem === stem);
    const mario = find('Mario & Luigi - Superstar Saga (USA)');
    if (mario)
      lib.shellEdits.set(mario.key, { shell: { outline: 'auto', colour: 'c0282c', finish: 'glitter' } });
    const kirby = find("Kirby's Dream Land (USA, Europe)");
    if (kirby) lib.labelEdits.set(kirby.id, { kind: 'none' });
    for (const stem of ['Pokemon - Gold Version (USA, Europe)', 'Metroid - Zero Mission (USA)']) {
      const r = find(stem);
      if (!r) continue;
      const ref = `fake-online:${r.id}`;
      this.generated.set(ref, () => makeLabelPng(`online${r.id}`, r.system, 'ONLINE'));
      lib.labelEdits.set(r.id, { kind: 'art', origin: 'online', original: ref, art: ref });
    }
    // Reopening keeps the edits, as the real store does.
    const prev = this.libraries.get(id);
    if (prev) {
      lib.shellEdits = prev.shellEdits;
      lib.labelEdits = prev.labelEdits;
    }
    this.libraries.set(id, lib);
    this.last = id;
    return lib;
  }

  private lib(id: LibraryId): FakeLibrary {
    const l = this.libraries.get(id);
    if (!l) throw new Error(`No library called ${id}`);
    return l;
  }

  view(lib: FakeLibrary, rom: RomInfo): CartView {
    const shellEdit = lib.shellEdits.get(rom.key);
    const imported = lib.importedShells.get(rom.key);
    const shell = shellEdit ? (shellEdit.shell === 'default' ? undefined : shellEdit.shell) : imported;
    const labelEdit = lib.labelEdits.get(rom.id);
    const importedLabel = lib.importedLabels.get(rom.id);
    const label: LabelState | undefined =
      labelEdit ??
      (importedLabel
        ? { kind: 'art', origin: 'sd-import', original: importedLabel, art: importedLabel }
        : undefined);
    return {
      rom,
      shell,
      label,
      hasImportedLabel: importedLabel !== undefined,
      shellSource: shellEdit ? 'edited' : imported ? 'imported' : 'default',
      labelSource: labelEdit
        ? labelEdit.kind === 'art' && labelEdit.origin === 'online' && !labelEdit.crop
          ? 'online'
          : 'edited'
        : importedLabel
          ? 'imported'
          : 'default',
      shellEditable: keyOk(rom.stem),
    };
  }

  private snapshot(lib: FakeLibrary): LibrarySnapshot {
    const order = { GBA: 0, GB: 1, GBC: 2 };
    const views = lib.roms
      .map((r) => this.view(lib, r))
      .sort((a, b) => order[a.rom.system] - order[b.rom.system] || (a.rom.stem < b.rom.stem ? -1 : 1));
    return { library: lib.record, views };
  }

  setCrcs(id: LibraryId, items: { id: string; crc: string }[]): void {
    const lib = this.lib(id);
    const m = new Map(items.map((i) => [i.id, i.crc]));
    lib.roms = lib.roms.map((r) => (m.has(r.id) ? { ...r, crc: m.get(r.id) } : r));
  }

  async lastLibrary() {
    await delay(5);
    if (this.last) return this.libraries.get(this.last)?.record;
    return undefined;
  }
  async load(id: LibraryId) {
    await delay(20);
    return this.snapshot(this.lib(id));
  }
  async setShell(id: LibraryId, key: string, edit: ShellEdit | undefined) {
    return this.setShells(id, [key], edit);
  }
  async setShells(id: LibraryId, keys: string[], edit: ShellEdit | undefined) {
    await delay(5);
    const lib = this.lib(id);
    for (const k of keys) {
      if (edit) lib.shellEdits.set(k, edit);
      else lib.shellEdits.delete(k);
    }
    const ks = new Set(keys);
    return lib.roms.filter((r) => ks.has(r.key)).map((r) => this.view(lib, r));
  }
  async setLabel(id: LibraryId, cartId: string, label: LabelState | undefined) {
    await delay(5);
    const lib = this.lib(id);
    if (label) lib.labelEdits.set(cartId, label);
    else lib.labelEdits.delete(cartId);
    const rom = lib.roms.find((r) => r.id === cartId);
    if (!rom) throw new Error(`No cart ${cartId}`);
    return this.view(lib, rom);
  }
  async resetCart(id: LibraryId, cartId: string) {
    await delay(5);
    const lib = this.lib(id);
    const rom = lib.roms.find((r) => r.id === cartId);
    if (!rom) throw new Error(`No cart ${cartId}`);
    lib.labelEdits.delete(cartId);
    lib.shellEdits.delete(rom.key);
    return lib.roms.filter((r) => r.key === rom.key).map((r) => this.view(lib, r));
  }
  async resetAll(id: LibraryId) {
    await delay(20);
    const lib = this.lib(id);
    lib.labelEdits.clear();
    lib.shellEdits.clear();
    return this.snapshot(lib);
  }
  async putBlob(bytes: Uint8Array, type: string) {
    const ref = hashOf(bytes);
    this.blobs.set(ref, { bytes, type });
    return ref;
  }
  async getBlob(ref: BlobRef) {
    const b = this.blobs.get(ref);
    if (b) return b.bytes;
    const gen = this.generated.get(ref);
    if (gen) {
      const bytes = await gen();
      this.blobs.set(ref, { bytes, type: 'image/png' });
      return bytes;
    }
    throw new Error(`No blob ${ref}`);
  }
  async getSettings() {
    return { ...this.settings };
  }
  async saveSettings(s: Settings) {
    this.settings = { ...s };
  }
}

class FakeIngest implements IngestApi {
  readonly canPickDirectory: boolean;
  constructor(
    private store: FakeStore,
    private opts: FakeOptions,
  ) {
    this.canPickDirectory =
      opts.canPickDirectory ?? (typeof window !== 'undefined' && 'showDirectoryPicker' in window);
  }

  private async run(id: LibraryId, handle: unknown, onEvent: (e: IngestEvent) => void): Promise<void> {
    const step = this.opts.stepMs ?? 30;
    onEvent({ type: 'layout', layout: 'onion' });
    const n = this.opts.carts ?? 41;
    for (const phase of ['list', 'headers', 'import'] as const) {
      for (let done = 0; done <= n; done += Math.max(1, Math.ceil(n / 6))) {
        onEvent({ type: 'progress', phase, done, total: n });
        await delay(step);
      }
      onEvent({ type: 'progress', phase, done: n, total: n });
    }
    const lib = this.store.createLibrary(id, handle);
    onEvent({ type: 'ready', library: id, carts: lib.roms.length, skipped: lib.record.skipped });
    // CRCs in the background.
    void (async () => {
      const roms = lib.roms;
      const batch = Math.max(1, Math.ceil(roms.length / 8));
      for (let i = 0; i < roms.length; i += batch) {
        await delay(step * 3);
        const items = roms.slice(i, i + batch).map((r, j) => ({ id: r.id, crc: fakeCrc(i + j) }));
        this.store.setCrcs(id, items);
        onEvent({
          type: 'progress',
          phase: 'crc',
          done: Math.min(roms.length, i + batch),
          total: roms.length,
        });
        onEvent({ type: 'crc', items });
      }
      onEvent({ type: 'done' });
    })();
  }

  async open(source: File[] | FileSystemDirectoryHandle, onEvent: (e: IngestEvent) => void) {
    let id: string;
    if (Array.isArray(source)) {
      const first = source[0];
      if (!first) {
        onEvent({ type: 'error', message: 'The folder is empty.' });
        throw new Error('The folder is empty.');
      }
      id = (first.webkitRelativePath || first.name).split('/')[0] || 'ROMs';
    } else id = source.name;
    await this.run(id, Array.isArray(source) ? undefined : source, onEvent);
    return id;
  }

  /** One dropped folder opens under its name; several items as "Dropped items". Nothing is listed. */
  async openDropped(entries: FileSystemEntry[], onEvent: (e: IngestEvent) => void) {
    const only = entries.length === 1 ? entries[0] : undefined;
    const id = only?.isDirectory ? only.name : 'Dropped items';
    await this.run(id, undefined, onEvent);
    return id;
  }

  async reopen(library: LibraryId, onEvent: (e: IngestEvent) => void) {
    await this.run(library, { name: library }, onEvent);
    return true;
  }

  async crcOf(library: LibraryId, cartId: string) {
    await delay(50);
    const lib = this.store.libraries.get(library);
    const i = lib?.roms.findIndex((r) => r.id === cartId) ?? -1;
    const crc = lib?.roms[i]?.crc ?? fakeCrc(Math.max(0, i));
    this.store.setCrcs(library, [{ id: cartId, crc }]);
    return crc;
  }
}

function saveBytes(bytes: Uint8Array, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

class FakeExport implements ExportApi {
  constructor(
    private services: () => Services,
    private opts: FakeOptions,
  ) {}

  async downloadPng(view: CartView, settings: Settings) {
    const { render, store } = this.services();
    const label =
      !view.label || view.label.kind === 'text'
        ? ('text' as const)
        : view.label.kind === 'none'
          ? ('none' as const)
          : await store.getBlob(view.label.art);
    const png = await render.png(
      { system: view.rom.system, stem: view.rom.stem, header: view.rom.header, shell: view.shell, label },
      settings,
    );
    saveBytes(png, `${view.rom.stem}.png`, 'image/png');
  }

  private async progress(total: number, onProgress: (p: ExportProgress) => void, signal?: AbortSignal) {
    const step = this.opts.stepMs ?? 30;
    for (let done = 0; done <= total; done++) {
      if (signal?.aborted) throw abortError();
      onProgress({ done, total });
      if (done < total) await delay(step);
    }
  }

  async downloadImages(
    views: CartView[],
    _settings: Settings,
    onProgress: (p: ExportProgress) => void,
    signal?: AbortSignal,
  ) {
    await this.progress(views.length, onProgress, signal);
    return { written: views.length, skipped: [], warnings: [] };
  }

  async downloadLabels(library: LibraryId, onProgress: (p: ExportProgress) => void, signal?: AbortSignal) {
    const snap = await this.services().store.load(library);
    const labelled = snap.views.filter((v) => v.label?.kind === 'art');
    await this.progress(labelled.length, onProgress, signal);
    const skipped = snap.views
      .filter((v) => !v.shellEditable && v.shellSource === 'edited')
      .map((v) => ({ id: v.rom.id, reason: "its name can't have a shell line" }));
    const warnings = snap.views
      .filter((v) => v.label && v.label.kind !== 'art' && v.labelSource === 'edited')
      .map(
        (v) =>
          `${v.rom.stem}: uses a ${v.label?.kind === 'none' ? 'cleared' : 'text'} label, but the zip can't delete a label file already on the card.`,
      );
    return { written: labelled.length, skipped, warnings };
  }
}

class FakeArt implements ArtApi {
  private state: ArtStatus = { state: 'off' };
  private listeners = new Set<(s: ArtStatus) => void>();

  constructor(
    private services: () => Services,
    private opts: FakeOptions,
  ) {}

  private set(s: ArtStatus) {
    this.state = s;
    for (const l of this.listeners) l(s);
  }
  status() {
    return this.state;
  }
  subscribe(listener: (s: ArtStatus) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  setHost(host: string) {
    this.set(host ? { state: 'untested', host } : { state: 'off' });
  }
  async test(host: string): Promise<ArtStatus> {
    if (!host) {
      this.set({ state: 'off' });
      return this.state;
    }
    this.set({ state: 'untested', host });
    await delay((this.opts.stepMs ?? 30) * 15);
    const s: ArtStatus = /fail|down|unavailable/.test(host)
      ? {
          state: 'unavailable',
          host,
          message: 'Online labels are unavailable: the index could not be read (no CORS headers).',
        }
      : { state: 'ready', host, carts: 2875 };
    this.set(s);
    return s;
  }
  async fetchLabel(_library: LibraryId, rom: RomInfo): Promise<FetchedLabel | null> {
    if (this.state.state !== 'ready') throw new Error('Online labels are off.');
    await delay((this.opts.stepMs ?? 30) * 10);
    if (!rom.crc || rom.crc.endsWith('0') || rom.crc.endsWith('7')) return null;
    return { png: await makeLabelPng(`online${rom.id}`, rom.system, 'ONLINE'), kind: 'real' };
  }
  async fetchMissing(
    library: LibraryId,
    views: CartView[],
    onProgress: (p: ExportProgress) => void,
    signal?: AbortSignal,
  ) {
    const { store } = this.services();
    let applied = 0;
    let missed = 0;
    let skipped = 0;
    onProgress({ done: 0, total: views.length });
    for (let i = 0; i < views.length; i++) {
      if (signal?.aborted) throw abortError();
      const v = views[i]!;
      await delay(this.opts.stepMs ?? 30);
      if (v.label?.kind === 'art' && v.label.origin !== 'online') skipped++;
      else {
        const got = await this.fetchLabel(library, { ...v.rom, crc: v.rom.crc ?? fakeCrc(i) });
        if (got) {
          const ref = await store.putBlob(got.png, 'image/png');
          await store.setLabel(library, v.rom.id, { kind: 'art', origin: 'online', original: ref, art: ref });
          applied++;
        } else missed++;
      }
      onProgress({ done: i + 1, total: views.length });
    }
    return { applied, missed, skipped };
  }
}

export function createFakeServices(opts: FakeOptions = {}): Services & { store: FakeStore } {
  const store = new FakeStore(opts);
  if (opts.remembered) store.createLibrary('SDCARD', { name: 'SDCARD' });
  const services: Services & { store: FakeStore } = {
    render: createFakeRender({ latencyMs: opts.stepMs === 0 ? 0 : undefined }),
    store,
    ingest: new FakeIngest(store, opts),
    exporter: new FakeExport(() => services, opts),
    art: new FakeArt(() => services, opts),
  };
  return services;
}
