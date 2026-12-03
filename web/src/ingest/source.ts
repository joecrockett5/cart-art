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
    let node = root;
    for (const seg of parts.slice(1, -1)) {
      let next = node.dirs.get(seg);
      if (!next) node.dirs.set(seg, (next = newNode()));
      node = next;
    }
    node.files.set(parts[parts.length - 1]!, f);
  }
  const name = rootName ?? LOOSE_FILES_ROOT;
  return treeDir(name, name, root);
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
