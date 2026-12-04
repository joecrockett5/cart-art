// Service interfaces between the UI (track C) and the modules behind it (tracks A, B, D). docs/ARCHITECTURE.md §3.
// Owned by the lead: implementations live in their tracks' directories; the UI receives a `Services` object and
// never imports an implementation directly. Ask for changes in the hand-back.

import type { RenderApi } from './render/api';
import type { LibraryId, LibraryRecord } from './store/schema';
import type {
  BlobRef,
  CartView,
  LabelState,
  RomInfo,
  Settings,
  ShellEdit,
  SkippedFile,
  System,
} from './types';

// ---------------------------------------------------------------- store (track B, web/src/store/)

export interface LibrarySnapshot {
  library: LibraryRecord;
  /** Sorted by system (GBA, GB, GBC) then stem. */
  views: CartView[];
}

export interface StoreApi {
  /** The most recently opened library, if any (for "reopen" on start). */
  lastLibrary(): Promise<LibraryRecord | undefined>;
  load(library: LibraryId): Promise<LibrarySnapshot>;
  /** Set or clear (undefined) the shell edit for an NFC key; returns the updated views of every affected cart. */
  setShell(library: LibraryId, key: string, edit: ShellEdit | undefined): Promise<CartView[]>;
  /** Set or clear (undefined = back to imported/none) the label edit for a cart. */
  setLabel(library: LibraryId, cartId: string, label: LabelState | undefined): Promise<CartView>;
  /** Apply one shell edit to many keys in one transaction (bulk edit). */
  setShells(library: LibraryId, keys: string[], edit: ShellEdit | undefined): Promise<CartView[]>;
  /** Remove every edit of one cart (its label edit and its key's shell edit). */
  resetCart(library: LibraryId, cartId: string): Promise<CartView[]>;
  resetAll(library: LibraryId): Promise<LibrarySnapshot>;
  putBlob(bytes: Uint8Array, type: string): Promise<BlobRef>;
  getBlob(ref: BlobRef): Promise<Uint8Array>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
}

// ---------------------------------------------------------------- ingest (track B, web/src/ingest/)

export type IngestEvent =
  | { type: 'layout'; layout: LibraryRecord['layout'] }
  | { type: 'progress'; phase: 'list' | 'headers' | 'import' | 'crc'; done: number; total: number }
  /** Headers read and the library written to the DB: the grid can load it now. CRCs continue in the background. */
  | {
      type: 'ready';
      library: LibraryId;
      carts: number;
      skipped: SkippedFile[];
      /** The SD card's `Roms/` folder itself was opened, so `Labels/` and the shells beside it weren't read. */
      romsFolder?: boolean;
    }
  | { type: 'crc'; items: { id: string; crc: string }[] }
  | { type: 'done' }
  | { type: 'error'; message: string };

export interface IngestApi {
  /** Open from `<input webkitdirectory>` files, or a directory handle where FSA exists. */
  open(source: File[] | FileSystemDirectoryHandle, onEvent: (e: IngestEvent) => void): Promise<LibraryId>;
  /**
   * Open what was dropped on the page (`DataTransferItem.webkitGetAsEntry()`): one folder, or several items as one
   * folder. Read one folder at a time, so unreadable folders the scan doesn't need don't matter (DECISIONS D17).
   */
  openDropped(entries: FileSystemEntry[], onEvent: (e: IngestEvent) => void): Promise<LibraryId>;
  /** Re-open the stored handle of a library (asks permission); false if unavailable. */
  reopen(library: LibraryId, onEvent: (e: IngestEvent) => void): Promise<boolean>;
  /** CRC of one ROM now (jumps the background queue); cached. */
  crcOf(library: LibraryId, cartId: string): Promise<string>;
  /** Whether FSA directory picking is available here. */
  readonly canPickDirectory: boolean;
}

// ---------------------------------------------------------------- export (track D, web/src/export/)

export interface ExportReport {
  written: number;
  /** Carts left out, with a reason the UI shows (e.g. "stem can't have a shell line"). */
  skipped: { id: string; reason: string }[];
  warnings: string[];
}

export interface ExportProgress {
  done: number;
  total: number;
}

export interface ExportApi {
  /** Download one cart as `<stem>.png`. */
  downloadPng(view: CartView, settings: Settings): Promise<void>;
  /** Download many as one zip with `GBA/`, `GB/`, `GBC/` folders, streamed from a Worker. */
  downloadImages(
    views: CartView[],
    settings: Settings,
    onProgress: (p: ExportProgress) => void,
    signal?: AbortSignal,
  ): Promise<ExportReport>;
  /** The slot-format `Labels/` zip for the whole library (brief §5.5). */
  downloadLabels(
    library: LibraryId,
    onProgress: (p: ExportProgress) => void,
    signal?: AbortSignal,
  ): Promise<ExportReport>;
}

// ---------------------------------------------------------------- online labels (track D, web/src/art/)

export type ArtStatus =
  | { state: 'off' } // no host configured
  | { state: 'untested'; host: string }
  | { state: 'ready'; host: string; carts: number } // index loaded
  | { state: 'unavailable'; host: string; message: string }; // message: a whole sentence, shown as it is

export interface FetchedLabel {
  /** Label PNG exactly as slot-mini would write it. */
  png: Uint8Array;
  kind: 'real' | 'logo';
}

export interface FetchMissingReport {
  applied: number;
  missed: number;
  /** Carts that already had an imported or uploaded label, or a deliberately cleared one (never changed in bulk). */
  skipped: number;
  /** Set when the run stopped because the host could not be reached. */
  lost?: string;
}

export interface ArtApi {
  status(): ArtStatus;
  subscribe(listener: (s: ArtStatus) => void): () => void;
  /** The saved `Settings.artHost` changed (including to ''): use it from now on and notify subscribers. */
  setHost(host: string): void;
  /** Fetch the index from `host` (the Settings "Test" button). */
  test(host: string): Promise<ArtStatus>;
  /** Fetch one cart's label without applying it (the UI previews it and asks before replacing a user label). */
  fetchLabel(library: LibraryId, rom: RomInfo, prefer?: 'real' | 'logo'): Promise<FetchedLabel | null>;
  /** "Fetch missing for the selected carts": applies only to carts with no label or a text/online one. */
  fetchMissing(
    library: LibraryId,
    views: CartView[],
    onProgress: (p: ExportProgress) => void,
    signal?: AbortSignal,
  ): Promise<FetchMissingReport>;
}

// ---------------------------------------------------------------- composition

export interface Services {
  render: RenderApi;
  store: StoreApi;
  ingest: IngestApi;
  exporter: ExportApi;
  art: ArtApi;
}

/** Re-exported so UI code needs one import. */
export type { LibraryId, System };
