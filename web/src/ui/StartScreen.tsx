// The empty state (brief §5.1): open a ROMs folder (FSA directory picker where it exists, `<input webkitdirectory>`
// everywhere), or reopen the last one. Also the ingest progress shown while a folder is read.

import { useLayoutEffect, useRef } from 'preact/hooks';
import type { IngestEvent } from '../services';
import type { LibraryRecord } from '../store/schema';

type Picker = (opts?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;

function directoryPicker(): Picker | undefined {
  const w = window as unknown as { showDirectoryPicker?: Picker };
  return typeof w.showDirectoryPicker === 'function' ? w.showDirectoryPicker.bind(window) : undefined;
}

export interface StartScreenProps {
  canPickDirectory: boolean;
  last?: LibraryRecord;
  onFiles: (files: File[]) => void;
  onHandle: (handle: FileSystemDirectoryHandle) => void;
  onReopen: (id: string) => void;
}

export function FolderInput({
  onFiles,
  inputRef,
}: {
  onFiles: (f: File[]) => void;
  inputRef: { current: HTMLInputElement | null };
}) {
  // `webkitdirectory` is not in Preact's attribute types; set it on the element.
  useLayoutEffect(() => {
    inputRef.current?.setAttribute('webkitdirectory', '');
    inputRef.current?.setAttribute('directory', '');
  }, []);
  return (
    <input
      ref={inputRef}
      type="file"
      multiple
      class="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      data-testid="folder-input"
      onChange={(e) => {
        const input = e.currentTarget as HTMLInputElement;
        const files = [...(input.files ?? [])];
        input.value = '';
        // No files is still an answer: Firefox and Safari give none for a folder they couldn't read whole (D17).
        onFiles(files);
      }}
    />
  );
}

/** Opens the folder picker: the FSA picker where available (so the folder can be reopened), else the input. */
export async function pickFolder(
  canPick: boolean,
  input: HTMLInputElement | null,
  onHandle: (h: FileSystemDirectoryHandle) => void,
): Promise<void> {
  const picker = canPick ? directoryPicker() : undefined;
  if (!picker) {
    input?.click();
    return;
  }
  try {
    onHandle(await picker({ id: 'roms', mode: 'read' }));
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return; // the user closed the picker
    input?.click(); // e.g. a SecurityError in a frame: fall back to the input
  }
}

export function StartScreen(p: StartScreenProps) {
  const input = useRef<HTMLInputElement>(null);
  const reopenable = p.last?.hasHandle;
  return (
    <section class="start" aria-labelledby="start-h">
      <h2 id="start-h">Make cartridge images for your ROMs</h2>
      <p class="lede">
        Choose your SD card (or any folder of GB, GBC and GBA ROMs). Every cart gets a transparent PNG (1000 ×
        1000, or smaller if you choose, and on a background colour if you set one), drawn the way slot-mini
        draws it, with your labels and shell colours.
      </p>
      <div class="start-actions">
        <button
          type="button"
          class="primary big"
          onClick={() => void pickFolder(p.canPickDirectory, input.current, p.onHandle)}
        >
          Open ROMs folder
        </button>
        {reopenable && p.last && (
          <button type="button" class="big" onClick={() => p.onReopen(p.last!.id)}>
            Reopen {p.last.id}
          </button>
        )}
        <FolderInput onFiles={p.onFiles} inputRef={input} />
      </div>
      <p class="hint">Or drag the SD card, or a folder of ROMs, onto this page.</p>
      {p.canPickDirectory && (
        <p class="hint">
          <button type="button" class="link" onClick={() => input.current?.click()}>
            Use the browser's folder upload instead
          </button>{' '}
          (it can't be reopened later).
        </p>
      )}
      {!p.canPickDirectory && (
        <p class="hint">
          This browser can't keep access to a folder, so you'll choose it again on each visit; your edits are
          kept. The browser may ask whether to "upload" the files: that only lets this page read them, and
          nothing is sent anywhere.
        </p>
      )}
      <div class="start-notes">
        <h3>What to choose</h3>
        <ul>
          <li>
            The SD card's root: ROMs in <code>Roms/GBA</code>, <code>Roms/GB</code> and <code>Roms/GBC</code>.
            Labels in <code>Labels/</code> and shells in <code>cart_shell.txt</code> are imported too.
          </li>
          <li>
            Or a folder with <code>GBA/</code>, <code>GB/</code> and <code>GBC/</code> folders inside.
          </li>
          <li>Zipped ROMs aren't supported yet: they are listed and skipped.</li>
        </ul>
        <p class="privacy">
          Your ROMs stay on this computer. Nothing is uploaded: the app reads file names and headers in the
          browser.
        </p>
      </div>
    </section>
  );
}

const PHASE_TEXT: Record<'list' | 'headers' | 'import' | 'crc', string> = {
  list: 'Finding ROMs',
  headers: 'Reading headers',
  import: 'Importing labels and shells',
  crc: 'Checking files',
};

export type IngestProgress = Extract<IngestEvent, { type: 'progress' }>;

export function IngestView({ name, progress }: { name: string; progress: IngestProgress | null }) {
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : undefined;
  const text = progress ? PHASE_TEXT[progress.phase] : 'Opening';
  // The button that started this is gone: put focus on the heading so it isn't lost and the folder is read out.
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  return (
    <section class="start" aria-labelledby="ingest-h" aria-busy="true">
      <h2 id="ingest-h" ref={heading} tabIndex={-1}>
        Opening {name}…
      </h2>
      <div class="progress-block">
        <label for="ingest-p">
          {text}
          {progress &&
            progress.total > 0 &&
            ` (${progress.done.toLocaleString('en')} of ${progress.total.toLocaleString('en')})`}
        </label>
        <progress id="ingest-p" max={100} value={pct} />
      </div>
    </section>
  );
}

export function ProgressBar({ phase, done, total }: { phase: string; done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      class="mini-progress"
      role="progressbar"
      aria-label={phase}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <span>
        {phase} {done.toLocaleString('en')}/{total.toLocaleString('en')}
      </span>
      <span class="bar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}
