// Notices above the grid: files skipped on import (brief §5.1), errors, and the progress dialog for long tasks.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { SkippedFile } from '../types';
import { Dialog } from './Dialog';

const REASON: Record<SkippedFile['reason'], (n: number) => string> = {
  zipped: (n) =>
    `${n} zipped ROM${n === 1 ? '' : 's'} ${n === 1 ? "isn't" : "aren't"} supported yet: unzip ${n === 1 ? 'it' : 'them'} to include ${n === 1 ? 'it' : 'them'}.`,
  'unknown-extension': (n) =>
    `${n} file${n === 1 ? '' : 's'} ${n === 1 ? "isn't a" : "aren't"} GB, GBC or GBA ROM${n === 1 ? '' : 's'}.`,
  'unsupported-system': (n) =>
    `${n} file${n === 1 ? ' is' : 's are'} for a system this app doesn't draw carts for (Game Boy Advance Video).`,
  duplicate: (n) =>
    `${n} ROM${n === 1 ? ' has' : 's have'} the same name as another in the same system folder; the first one is used.`,
  unreadable: (n) => `${n} file${n === 1 ? '' : 's'} couldn't be read.`,
  'not-a-png': (n) =>
    `${n} label file${n === 1 ? " isn't a PNG the device can show, so its cart uses" : "s aren't PNGs the device can show, so their carts use"} the text label.`,
};

export function skippedSummary(skipped: readonly SkippedFile[]): string[] {
  const by = new Map<SkippedFile['reason'], number>();
  for (const s of skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1);
  return (
    ['zipped', 'unknown-extension', 'unsupported-system', 'duplicate', 'unreadable', 'not-a-png'] as const
  )
    .filter((r) => by.has(r))
    .map((r) => REASON[r](by.get(r)!));
}

export function unpairedSummary(n: number): string {
  return `${n} label file${n === 1 ? '' : 's'} in Labels/ ${n === 1 ? 'matches' : 'match'} no ROM name, so the device won't show ${n === 1 ? 'it' : 'them'} either (check accents and spelling).`;
}

export function SkippedNotice({
  skipped,
  unpaired = [],
  onDismiss,
}: {
  skipped: readonly SkippedFile[];
  /** `Labels/` files that pair with no ROM (LibraryRecord.unpairedLabels). */
  unpaired?: readonly string[];
  onDismiss: () => void;
}) {
  if (skipped.length === 0 && unpaired.length === 0) return null;
  const files = [...skipped.map((s) => ({ path: s.path, why: s.reason.replaceAll('-', ' ') }))].concat(
    unpaired.map((path) => ({ path, why: 'label with no ROM' })),
  );
  return (
    <div class="notice" role="region" aria-label="Skipped files">
      <div class="notice-text">
        {skippedSummary(skipped).map((s) => (
          <p key={s}>{s}</p>
        ))}
        {unpaired.length > 0 && <p>{unpairedSummary(unpaired.length)}</p>}
        <details>
          <summary>Show the {files.length === 1 ? 'file' : `${files.length} files`}</summary>
          <ul class="file-list">
            {files.map((f) => (
              <li key={f.path}>
                <code>{f.path}</code> <span class="muted">({f.why})</span>
              </li>
            ))}
          </ul>
        </details>
      </div>
      <button
        type="button"
        class="icon-button"
        aria-label="Dismiss the skipped files notice"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

/** The SD card's `Roms/` folder itself was opened: `Labels/` and the shells sit beside it, outside what was read. */
export function RomsFolderNotice({ folder, onDismiss }: { folder: string; onDismiss: () => void }) {
  return (
    <div class="notice" role="region" aria-label="Labels and shells not read">
      <div class="notice-text">
        <p>
          This is the SD card’s <code>{folder}</code> folder, so the card’s <code>Labels/</code> and shell
          colours beside it weren’t read. To use them, open the SD card itself (the folder holding{' '}
          <code>{folder}/</code> and <code>Labels/</code>), or drag the card onto this page.
        </p>
      </div>
      <button
        type="button"
        class="icon-button"
        aria-label="Dismiss the labels and shells notice"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

/** What the banner offers besides Copy details: "Retry", or a next step such as "Choose the folder…". */
export interface ErrorAction {
  label: string;
  run: () => void;
}

export function ErrorBanner({
  message,
  onRetry,
  action,
  onDismiss,
}: {
  message: string;
  onRetry?: () => void;
  action?: ErrorAction;
  onDismiss?: () => void;
}) {
  return (
    <div class="notice error" role="alert">
      <div class="notice-text">
        <p>{message}</p>
      </div>
      <div class="row">
        {action && (
          <button type="button" class="primary" onClick={action.run}>
            {action.label}
          </button>
        )}
        {onRetry && (
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        )}
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(message).catch(() => undefined)}
          title="Copy the error to the clipboard"
        >
          Copy details
        </button>
        {onDismiss && (
          <button type="button" class="icon-button" aria-label="Dismiss the error" onClick={onDismiss}>
            ×
          </button>
        )}
      </div>
    </div>
  );
}

export interface TaskResult {
  heading: string;
  lines: string[];
  error?: boolean;
}

export interface TaskState {
  title: string;
  done: number;
  total: number;
  /** Note shown during the task (e.g. the Labels/ merge reminder). */
  note?: ComponentChildren;
  result?: TaskResult;
}

export function ProgressDialog({
  task,
  onCancel,
  onClose,
}: {
  task: TaskState;
  onCancel: () => void;
  onClose: () => void;
}) {
  const finished = !!task.result;
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (finished) done.current?.focus();
  }, [finished]);
  const pct = task.total > 0 ? Math.round((task.done / task.total) * 100) : 0;
  return (
    <Dialog
      title={task.title}
      onClose={finished ? onClose : onCancel}
      class="dialog-small"
      hideClose={!finished}
    >
      {task.note}
      {/* One live region for the whole task, there from the start, so the outcome is read once when it lands. */}
      <p class="sr-only" role="status">
        {task.result?.heading ?? ''}
      </p>
      {!finished ? (
        <>
          <div
            class="progress-block"
            role="progressbar"
            aria-label={task.title}
            aria-valuemin={0}
            aria-valuemax={task.total || 1}
            aria-valuenow={task.done}
            aria-valuetext={task.total ? `${task.done} of ${task.total}` : 'Starting'}
          >
            <span>
              {task.total
                ? `${task.done.toLocaleString('en')} of ${task.total.toLocaleString('en')}`
                : 'Starting…'}
            </span>
            <span class="bar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </span>
          </div>
          <div class="dialog-actions">
            <button type="button" onClick={onCancel} data-autofocus>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <div class={task.result!.error ? 'result error' : 'result'}>
            <p>
              <strong>{task.result!.heading}</strong>
            </p>
            {task.result!.lines.length > 0 && (
              <ul>
                {task.result!.lines.slice(0, 50).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
                {task.result!.lines.length > 50 && <li>…and {task.result!.lines.length - 50} more</li>}
              </ul>
            )}
          </div>
          <div class="dialog-actions">
            <button ref={done} type="button" class="primary" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
