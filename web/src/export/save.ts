// Where a download goes (docs/ARCHITECTURE.md §8): a file the user picks with `showSaveFilePicker`, written as the
// chunks arrive, where the File System Access API exists; otherwise the chunks become a Blob that is downloaded
// with an `<a download>` click. Call `openSaveSink` straight from the click handler, before any other await, so
// the picker still has the user's activation.

export interface SaveSink {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  /** Discard what was written (the picked file is left untouched or removed by the browser). */
  abort(): Promise<void>;
}

export type OpenSaveSink = (name: string, type: string) => Promise<SaveSink>;

interface WritableLike {
  write(data: BufferSource): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<WritableLike> }>;

const DESCRIPTIONS: Record<string, [string, string]> = {
  'application/zip': ['Zip archive', '.zip'],
  'image/png': ['PNG image', '.png'],
};

export interface SaveEnv {
  showSaveFilePicker?: SavePicker;
  document: Document;
  URL: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
}

function defaultEnv(): SaveEnv {
  return {
    showSaveFilePicker: (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker?.bind(
      globalThis,
    ),
    document,
    URL,
  };
}

export async function openSaveSink(
  name: string,
  type: string,
  env: SaveEnv = defaultEnv(),
): Promise<SaveSink> {
  if (env.showSaveFilePicker) {
    const [description, ext] = DESCRIPTIONS[type] ?? ['File', ''];
    const handle = await env.showSaveFilePicker({
      suggestedName: name,
      types: ext ? [{ description, accept: { [type]: [ext] } }] : [],
    });
    const writable = await handle.createWritable();
    return {
      write: (chunk) => writable.write(chunk as Uint8Array<ArrayBuffer>),
      close: () => writable.close(),
      abort: () => writable.abort().catch(() => {}),
    };
  }
  return blobSink(name, type, env);
}

/** Collect the chunks; the browser keeps large Blobs on disk, so this works for big zips too. */
export function blobSink(name: string, type: string, env: Pick<SaveEnv, 'document' | 'URL'>): SaveSink {
  let parts: BlobPart[] = [];
  return {
    async write(chunk) {
      parts.push(chunk as Uint8Array<ArrayBuffer>);
    },
    async close() {
      const url = env.URL.createObjectURL(new Blob(parts, { type }));
      parts = [];
      const a = env.document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      a.style.display = 'none';
      env.document.body.append(a);
      a.click();
      a.remove();
      // Some browsers start reading the Blob only after the click returns.
      setTimeout(() => env.URL.revokeObjectURL(url), 60_000);
    },
    async abort() {
      parts = [];
    },
  };
}
