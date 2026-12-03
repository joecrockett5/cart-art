// IndexedDB schema (docs/ARCHITECTURE.md §7). Owned by the lead in Phase 2: tracks use these names and record
// types and ask for changes in their hand-back. Any change bumps DB_VERSION and adds an upgrade step that migrates
// old data (.claude/rules/web.md).

import type { DBSchema, IDBPDatabase } from 'idb';
import { openDB } from 'idb';
import type { BlobRef, LabelState, RomInfo, Settings, ShellEdit, SkippedFile } from '../types';

export const DB_NAME = 'slot-cart-art';
export const DB_VERSION = 1;

/** The opened root's name (first path segment of `webkitRelativePath`, or the directory handle's name). */
export type LibraryId = string;

export interface LibraryRecord {
  id: LibraryId;
  layout: 'onion' | 'slot' | 'plain';
  openedAt: number;
  /** Raw text of `Labels/cart_shell.txt` and `App/slot-mini/data/cart_shell.txt` as imported (undefined = absent). */
  userShells?: string;
  systemShells?: string;
  /** The user file was not valid UTF-8: shells are not imported and never written (03-file-formats §4.2). */
  userShellsUnreadable?: boolean;
  skipped: SkippedFile[];
  /** `Labels/<SYS>/*.png` files that pair with no ROM (e.g. an NFD name beside an NFC ROM), sorted paths. */
  unpairedLabels?: string[];
  /** `FileSystemDirectoryHandle` where FSA exists, so the folder can be reopened (brief §5.1). */
  handle?: unknown;
}

export interface CartRecord extends RomInfo {
  library: LibraryId;
}

/** An SD `Labels/<SYS>/*.png` file found on import, keyed for device pairing (lower-cased exact name). */
export interface ImportedLabelRecord {
  library: LibraryId;
  /** `${system}/${name.toLowerCase()}`, e.g. `GBA/pokemon emerald.png`. */
  lookup: string;
  /** Real file name as found. */
  name: string;
  blob: BlobRef;
}

export interface EditRecord {
  library: LibraryId;
  /** Shell edits are keyed by NFC stem (shared across systems, like `cart_shell.txt`). */
  shellKey?: string;
  /** Label edits are keyed by cart id (`${system}/${key}`). */
  cartId?: string;
  /** `shell:${key}` or `label:${cartId}`. */
  id: string;
  shell?: ShellEdit;
  label?: LabelState;
  updatedAt: number;
}

export interface BlobRecord {
  hash: BlobRef;
  bytes: Blob;
  /** e.g. image/png; informational. */
  type: string;
}

export interface CrcRecord {
  /** `${path}|${size}|${lastModified}` (brief §5.1: cache by name, size and mtime). */
  id: string;
  crc: string;
}

export interface ArtIndexRecord {
  /** Normalised host. */
  host: string;
  etag?: string;
  /** ETag, or the CRC32 of the body when there is none (jobs.rs:65-70). */
  identity: string;
  fetchedAt: number;
  checkedAt: number;
  /** Raw index.json text. */
  body: string;
}

export interface ArtMissRecord {
  /** `${host}|${identity}|${crc}` */
  id: string;
  at: number;
}

export interface CartArtDB extends DBSchema {
  libraries: { key: LibraryId; value: LibraryRecord };
  carts: { key: [LibraryId, string]; value: CartRecord; indexes: { byLibrary: LibraryId } };
  importedLabels: {
    key: [LibraryId, string];
    value: ImportedLabelRecord;
    indexes: { byLibrary: LibraryId };
  };
  edits: { key: [LibraryId, string]; value: EditRecord; indexes: { byLibrary: LibraryId } };
  blobs: { key: BlobRef; value: BlobRecord };
  crcs: { key: string; value: CrcRecord };
  settings: { key: 'settings'; value: Settings };
  artIndex: { key: string; value: ArtIndexRecord };
  artMisses: { key: string; value: ArtMissRecord };
}

export type CartArtDb = IDBPDatabase<CartArtDB>;

export function openCartArtDb(name = DB_NAME): Promise<CartArtDb> {
  return openDB<CartArtDB>(name, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('libraries', { keyPath: 'id' });
        db.createObjectStore('carts', { keyPath: ['library', 'id'] }).createIndex('byLibrary', 'library');
        db.createObjectStore('importedLabels', { keyPath: ['library', 'lookup'] }).createIndex(
          'byLibrary',
          'library',
        );
        db.createObjectStore('edits', { keyPath: ['library', 'id'] }).createIndex('byLibrary', 'library');
        db.createObjectStore('blobs', { keyPath: 'hash' });
        db.createObjectStore('crcs', { keyPath: 'id' });
        db.createObjectStore('settings');
        db.createObjectStore('artIndex', { keyPath: 'host' });
        db.createObjectStore('artMisses', { keyPath: 'id' });
      }
      // Future versions: `if (oldVersion < 2) { ...migrate... }` — never drop user data silently.
    },
  });
}
