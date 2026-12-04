// A read-only directory tree over either `<input webkitdirectory>` files or a File System Access directory handle,
// so layout detection walks only the folders it needs (docs/ARCHITECTURE.md §4.1).

export interface SourceFile {
  name: string;
  /** Path from the opened root, including the root's name, `/`-separated (the `webkitRelativePath` form). */
  path: string;
  file(): Promise<File>;
}

export interface SourceDir {
  name: string;
  path: string;
  list(): Promise<{ dirs: SourceDir[]; files: SourceFile[] }>;
}

interface Node {
  dirs: Map<string, Node>;
  files: Map<string, File>;
}

const newNode = (): Node => ({ dirs: new Map(), files: new Map() });

function treeDir(name: string, path: string, node: Node): SourceDir {
  return {
    name,
    path,
    async list() {
      return {
        dirs: [...node.dirs].map(([n, child]) => treeDir(n, `${path}/${n}`, child)),
        files: [...node.files].map(([n, f]) => ({ name: n, path: `${path}/${n}`, file: async () => f })),
      };
    },
  };
}

/** Name used when files come without a `webkitRelativePath` (a plain multi-file pick). */
export const LOOSE_FILES_ROOT = 'Selected files';

/** Name of the folder made for several items dropped at once (an SD card's contents selected and dragged). */
export const DROPPED_ROOT = 'Dropped items';

/** The node for `segments` under `root`, made as needed. */
function nodeAt(root: Node, segments: readonly string[]): Node {
  let node = root;
  for (const seg of segments) {
    let next = node.dirs.get(seg);
    if (!next) node.dirs.set(seg, (next = newNode()));
    node = next;
  }
  return node;
}

/**
 * The tree of files picked with `<input webkitdirectory>`. The root is the first segment of `webkitRelativePath`.
 * Files from a second root (impossible from one picker) are ignored.
 */
export function dirFromFiles(files: readonly File[]): SourceDir {
  const root = newNode();
  let rootName: string | undefined;
  for (const f of files) {
    const rel = f.webkitRelativePath || '';
    const parts = rel ? rel.split('/') : [LOOSE_FILES_ROOT, f.name];
    if (parts.length < 2) continue;
    rootName ??= parts[0]!;
    if (parts[0] !== rootName) continue;
    nodeAt(root, parts.slice(1, -1)).files.set(parts[parts.length - 1]!, f);
  }
  const name = rootName ?? LOOSE_FILES_ROOT;
  return treeDir(name, name, root);
}

/**
 * A folder listed on the main thread and sent to the ingest Worker: what `listForScan` (scan.ts) gives for a
 * dropped folder, whose entries can't be sent to a Worker themselves. Paths start with the root's name.
 */
export interface Listing {
  kind: 'listing';
  root: string;
  /** Every folder listed, so that an empty one is still there. */
  dirs: string[];
  files: { path: string; file: File }[];
}

export const isListing = (s: unknown): s is Listing =>
  typeof s === 'object' && s !== null && (s as { kind?: unknown }).kind === 'listing';

export function dirFromListing(l: Listing): SourceDir {
  const root = newNode();
  const below = (path: string) => path.split('/').slice(1);
  for (const d of l.dirs) nodeAt(root, below(d));
  for (const { path, file } of l.files) {
    const parts = below(path);
    if (parts.length) nodeAt(root, parts.slice(0, -1)).files.set(parts[parts.length - 1]!, file);
  }
  return treeDir(l.root, l.root, root);
}

/** Read a callback-style File and Directory Entries call as a promise. */
const settle = <T>(call: (ok: (v: T) => void, err: (e: unknown) => void) => void) =>
  new Promise<T>((ok, err) => call(ok, err));

function entryList(
  entries: readonly FileSystemEntry[],
  path: string,
): { dirs: SourceDir[]; files: SourceFile[] } {
  const dirs: SourceDir[] = [];
  const files: SourceFile[] = [];
  for (const e of entries) {
    const p = `${path}/${e.name}`;
    if (e.isDirectory) dirs.push(dirFromEntry(e as FileSystemDirectoryEntry, p));
    else if (e.isFile) {
      const fe = e as FileSystemFileEntry;
      files.push({ name: e.name, path: p, file: () => settle<File>((ok, err) => fe.file(ok, err)) });
    }
  }
  return { dirs, files };
}

/**
 * A dropped folder (`DataTransferItem.webkitGetAsEntry`), read one folder at a time: unlike the folder upload, which
 * lists the whole tree first and, in Firefox, hands over nothing when any folder in it can't be read (such as the
 * hidden system folders macOS puts on an SD card), only the folders the scan asks for are read (DECISIONS D17).
 */
export function dirFromEntry(entry: FileSystemDirectoryEntry, path = entry.name): SourceDir {
  return {
    name: entry.name,
    path,
    async list() {
      const reader = entry.createReader();
      const all: FileSystemEntry[] = [];
      // `readEntries` gives a batch at a time (100 in Chromium) until an empty one.
      for (;;) {
        const batch = await settle<FileSystemEntry[]>((ok, err) => reader.readEntries(ok, err));
        if (batch.length === 0) break;
        all.push(...batch);
      }
      return entryList(all, path);
    },
  };
}

/** Several dropped items, as the contents of one folder named `DROPPED_ROOT`. */
export function dirFromEntries(entries: readonly FileSystemEntry[]): SourceDir {
  return { name: DROPPED_ROOT, path: DROPPED_ROOT, list: async () => entryList(entries, DROPPED_ROOT) };
}

/** The parts of `FileSystemDirectoryHandle` we use (async iteration is not in TypeScript's DOM lib here). */
interface DirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
}
interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

export function dirFromHandle(handle: FileSystemDirectoryHandle, path = handle.name): SourceDir {
  const h = handle as unknown as DirHandle;
  return {
    name: h.name,
    path,
    async list() {
      const dirs: SourceDir[] = [];
      const files: SourceFile[] = [];
      for await (const entry of h.values()) {
        const p = `${path}/${entry.name}`;
        if (entry.kind === 'directory') {
          dirs.push(dirFromHandle(entry as unknown as FileSystemDirectoryHandle, p));
        } else {
          files.push({ name: entry.name, path: p, file: () => entry.getFile() });
        }
      }
      return { dirs, files };
    },
  };
}
