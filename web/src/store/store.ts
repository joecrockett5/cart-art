// `StoreApi` over IndexedDB (docs/ARCHITECTURE.md §7, web/src/services.ts). Runs on the main thread: every call is
// a handful of small IndexedDB requests, and derivation is cheap.

import type { IDBPTransaction } from 'idb';
import { keyOk } from '../format/cartShell';
import { labelLookup } from '../format/stem';
import type { LibrarySnapshot, StoreApi } from '../services';
import { DEFAULT_SETTINGS, SYSTEMS, backgroundColour, outputSize } from '../types';
import type { BlobRef, CartView, LabelState, Settings, ShellEdit } from '../types';
import { getBlobBytes, putBlobBytes } from './blobs';
import { compareViews, deriveView, labelEditId, layeredOf, shellEditId } from './derive';
import type { DeriveParts } from './derive';
import { openCartArtDb } from './schema';
import type { CartArtDB, CartArtDb, CartRecord, EditRecord, LibraryId, LibraryRecord } from './schema';

type ReadTx = IDBPTransaction<CartArtDB, ('libraries' | 'carts' | 'edits' | 'importedLabels')[], 'readonly'>;
type EditsTx = IDBPTransaction<CartArtDB, ['edits'], 'readwrite'>;

/** Every `[library, *]` key of the compound-keyed stores (arrays sort after strings). */
export const libraryRange = (library: LibraryId): IDBKeyRange => IDBKeyRange.bound([library], [library, []]);

const READ_STORES = ['libraries', 'carts', 'edits', 'importedLabels'] as const;

function noLibrary(library: LibraryId): Error {
  return new Error(`No library named ${JSON.stringify(library)} has been opened.`);
}

async function snapshot(db: CartArtDb, library: LibraryId): Promise<LibrarySnapshot> {
  const tx = db.transaction([...READ_STORES], 'readonly');
  const [rec, carts, edits, imported] = await Promise.all([
    tx.objectStore('libraries').get(library),
    tx.objectStore('carts').index('byLibrary').getAll(library),
    tx.objectStore('edits').index('byLibrary').getAll(library),
    tx.objectStore('importedLabels').index('byLibrary').getAll(library),
  ]);
  await tx.done;
  if (!rec) throw noLibrary(library);
  const shellEdits = new Map<string, ShellEdit>();
  const labelEdits = new Map<string, LabelState>();
  for (const e of edits) {
    if (e.shellKey !== undefined && e.shell) shellEdits.set(e.shellKey, e.shell);
    if (e.cartId !== undefined && e.label) labelEdits.set(e.cartId, e.label);
  }
  const importedMap = new Map<string, BlobRef>(imported.map((r) => [r.lookup, r.blob]));
  const parts: DeriveParts = {
    layered: layeredOf(rec),
    shellEdit: (k) => shellEdits.get(k),
    labelEdit: (id) => labelEdits.get(id),
    imported: (lookup) => importedMap.get(lookup),
  };
  return { library: rec, views: carts.map((c) => deriveView(c, parts)).sort(compareViews) };
}

/** Views of the given carts, with targeted reads (no full-library scan). */
async function viewsOf(tx: ReadTx, rec: LibraryRecord, carts: CartRecord[]): Promise<CartView[]> {
  const library = rec.id;
  const edits = tx.objectStore('edits');
  const importedStore = tx.objectStore('importedLabels');
  const keys = [...new Set(carts.map((c) => c.key))];
  const [shellRecs, labelRecs, importedRecs] = await Promise.all([
    Promise.all(keys.map((k) => edits.get([library, shellEditId(k)]))),
    Promise.all(carts.map((c) => edits.get([library, labelEditId(c.id)]))),
    Promise.all(carts.map((c) => importedStore.get([library, labelLookup(c.system, c.stem)]))),
  ]);
  const shellEdits = new Map<string, ShellEdit>();
  keys.forEach((k, i) => {
    const s = shellRecs[i]?.shell;
    if (s) shellEdits.set(k, s);
  });
  const labelEdits = new Map<string, LabelState>();
  const imported = new Map<string, BlobRef>();
  carts.forEach((c, i) => {
    const l = labelRecs[i]?.label;
    if (l) labelEdits.set(c.id, l);
    const im = importedRecs[i];
    if (im) imported.set(im.lookup, im.blob);
  });
  const parts: DeriveParts = {
    layered: layeredOf(rec),
    shellEdit: (k) => shellEdits.get(k),
    labelEdit: (id) => labelEdits.get(id),
    imported: (lookup) => imported.get(lookup),
  };
  return carts.map((c) => deriveView(c, parts)).sort(compareViews);
}

/** Views of every cart whose NFC key is one of `keys` (shell edits are shared across systems, D13). */
async function viewsForKeys(db: CartArtDb, library: LibraryId, keys: string[]): Promise<CartView[]> {
  const tx = db.transaction([...READ_STORES], 'readonly');
  const carts = tx.objectStore('carts');
  const [rec, found] = await Promise.all([
    tx.objectStore('libraries').get(library),
    Promise.all([...new Set(keys)].flatMap((k) => SYSTEMS.map((s) => carts.get([library, `${s}/${k}`])))),
  ]);
  if (!rec) throw noLibrary(library);
  const views = await viewsOf(
    tx,
    rec,
    found.filter((c): c is CartRecord => c !== undefined),
  );
  await tx.done;
  return views;
}

function writeShell(store: EditsTx['store'], library: LibraryId, key: string, edit: ShellEdit | undefined) {
  const id = shellEditId(key);
  if (!edit) return store.delete([library, id]);
  const rec: EditRecord = { library, id, shellKey: key, shell: edit, updatedAt: Date.now() };
  return store.put(rec);
}

async function requireLibrary(db: CartArtDb, library: LibraryId): Promise<void> {
  if ((await db.getKey('libraries', library)) === undefined) throw noLibrary(library);
}

/**
 * The store. `db` defaults to the app database (`openCartArtDb()`); tests pass their own. Opening is lazy and
 * shared by every call.
 */
export function createStore(db?: CartArtDb | Promise<CartArtDb>): StoreApi {
  let dbp: Promise<CartArtDb> | undefined = db ? Promise.resolve(db) : undefined;
  const open = () => (dbp ??= openCartArtDb());

  return {
    async lastLibrary() {
      const all = await (await open()).getAll('libraries');
      let best: LibraryRecord | undefined;
      for (const r of all) if (!best || r.openedAt > best.openedAt) best = r;
      return best;
    },

    async load(library) {
      return snapshot(await open(), library);
    },

    async setShell(library, key, edit) {
      if (edit && !keyOk(key))
        throw new RangeError(`${JSON.stringify(key)} cannot have a cart_shell.txt line.`);
      const d = await open();
      await requireLibrary(d, library);
      const tx = d.transaction('edits', 'readwrite');
      await writeShell(tx.store, library, key, edit);
      await tx.done;
      return viewsForKeys(d, library, [key]);
    },

    async setShells(library, keys, edit) {
      const d = await open();
      await requireLibrary(d, library);
      // Keys that can never hold a line are left out of a bulk edit (the UI explains why per cart).
      const ok = edit ? keys.filter((k) => keyOk(k)) : keys;
      const tx = d.transaction('edits', 'readwrite');
      await Promise.all([...new Set(ok)].map((k) => writeShell(tx.store, library, k, edit)));
      await tx.done;
      return viewsForKeys(d, library, ok);
    },

    async setLabel(library, cartId, label) {
      const d = await open();
      const tx = d.transaction(['carts', 'edits'], 'readwrite');
      const cart = await tx.objectStore('carts').get([library, cartId]);
      if (!cart) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error(`No cart ${cartId} in ${library}.`);
      }
      const id = labelEditId(cartId);
      if (label) {
        const rec: EditRecord = { library, id, cartId, label, updatedAt: Date.now() };
        await tx.objectStore('edits').put(rec);
      } else {
        await tx.objectStore('edits').delete([library, id]);
      }
      await tx.done;
      const views = await viewsForKeys(d, library, [cart.key]);
      return views.find((v) => v.rom.id === cartId)!;
    },

    async resetCart(library, cartId) {
      const d = await open();
      const tx = d.transaction(['carts', 'edits'], 'readwrite');
      const cart = await tx.objectStore('carts').get([library, cartId]);
      if (!cart) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error(`No cart ${cartId} in ${library}.`);
      }
      const edits = tx.objectStore('edits');
      await Promise.all([
        edits.delete([library, labelEditId(cartId)]),
        edits.delete([library, shellEditId(cart.key)]),
      ]);
      await tx.done;
      return viewsForKeys(d, library, [cart.key]);
    },

    async resetAll(library) {
      const d = await open();
      await requireLibrary(d, library);
      const tx = d.transaction('edits', 'readwrite');
      await tx.store.delete(libraryRange(library));
      await tx.done;
      return snapshot(d, library);
    },

    async putBlob(bytes, type) {
      return putBlobBytes(await open(), bytes, type);
    },

    async getBlob(ref) {
      return getBlobBytes(await open(), ref);
    },

    async getSettings(): Promise<Settings> {
      // Fields added later (sizePx in 0.4.0, background in 0.6.0) take their defaults: the record is merged,
      // never replaced (DECISIONS D15, D18).
      const stored = await (await open()).get('settings', 'settings');
      const merged = { ...DEFAULT_SETTINGS, ...stored };
      return {
        ...merged,
        sizePx: outputSize(merged.sizePx),
        background: backgroundColour(merged.background) ?? DEFAULT_SETTINGS.background,
      };
    },

    async saveSettings(settings) {
      await (await open()).put('settings', { ...settings }, 'settings');
    },
  };
}
