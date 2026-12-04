// Plain, specific wording for the failures the app can't prevent: storage that's full or switched off, a folder
// that's gone or no longer allowed, a renderer that didn't load. Errors from Workers arrive as text only, so the
// known kinds are recognised by their DOMException name or, failing that, by the name in the message.

import type { SkippedFile } from '../types';
import type { FilterState } from './filter';

const KINDS = ['QuotaExceededError', 'NotFoundError', 'NotAllowedError', 'SecurityError'] as const;
type Kind = (typeof KINDS)[number];

function kindOf(e: unknown): Kind | undefined {
  const name = (e as { name?: unknown } | null)?.name;
  if (typeof name === 'string' && (KINDS as readonly string[]).includes(name)) return name as Kind;
  const text = errorText(e);
  return KINDS.find((k) => text.includes(k));
}

export function errorText(e: unknown): string {
  // A DOMException is an Error in browsers but not in every test DOM: read its message either way.
  const message = (e as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : String(e);
}

/** Says what went wrong in plain words, with the browser's own text after it for "Copy details". */
export function describeError(e: unknown): string {
  const detail = errorText(e);
  switch (kindOf(e)) {
    case 'QuotaExceededError':
      return `There's no room left to save this: the disk, or the browser's storage for this site, is full. Free up disk space (resetting carts whose labels you no longer need also frees some), then try again. (${detail})`;
    case 'NotFoundError':
      return `A file or folder the app was using isn't there any more: it may have been moved, renamed or deleted, or the card was removed. (${detail})`;
    case 'NotAllowedError':
    case 'SecurityError':
      return `The browser didn't allow access. (${detail})`;
    default:
      return detail;
  }
}

/** IndexedDB failed when the app started: nothing can be opened or saved. */
export function storageUnavailableText(e: unknown): string {
  const quota = kindOf(e) === 'QuotaExceededError';
  return quota
    ? `The browser's storage for this site is full, so folders can't be opened and edits can't be saved. Free up disk space, then reload the page. (${errorText(e)})`
    : `This browser isn't letting the app store data, so folders can't be opened and edits can't be saved. Private windows in some browsers do this, and so does a full disk. Open the app in a normal window or free up disk space, then reload the page. (${errorText(e)})`;
}

/** The render Worker didn't start (or its WebAssembly didn't load). */
export function rendererUnavailableText(e: unknown): string {
  return `Cart images can't be drawn: the renderer didn't start. Thumbnails, previews and downloads won't work until it does. Reload the page; if this keeps happening, the browser may be blocking WebAssembly. (${errorText(e)})`;
}

/** A remembered folder that the browser won't hand back. */
export function reopenDeniedText(name: string): string {
  return `The browser didn't give access to ${name} again. Choose the folder to open it: your edits are kept, because they're saved under the folder's name.`;
}

/** A remembered folder whose handle no longer reads (moved, deleted, card removed). */
export function reopenFailedText(name: string, e: unknown): string {
  return `${name} can't be read any more: it may have been moved, renamed or deleted, or the card isn't connected. Choose the folder again: your edits are kept. (${errorText(e)})`;
}

/** The library's empty state: why no carts were found, from what was skipped. */
/**
 * The folder upload gave no files. Firefox and Safari hand over nothing when a folder anywhere inside can't be read,
 * as happens with the hidden folders macOS puts on an SD card (DECISIONS D17).
 */
export const EMPTY_PICK_TEXT =
  'The browser gave this page no files from that folder. Firefox and Safari do that with a whole SD card when it holds a folder they can’t read, such as the hidden ones macOS adds. Drag the SD card onto this page instead.';

/** Something was dropped on the page that isn't a file or folder. */
export const NOTHING_DROPPED_TEXT =
  'Nothing that was dropped is a folder or file. Drag your SD card, or a folder of ROMs, onto this page.';

export function noRomsText(skipped: readonly SkippedFile[]): { heading: string; lines: string[] } {
  const count = (r: SkippedFile['reason']) => skipped.filter((s) => s.reason === r).length;
  const zipped = count('zipped');
  const other = skipped.filter((s) => s.reason !== 'zipped' && s.reason !== 'not-a-png').length;
  const lines: string[] = [];
  if (zipped > 0) {
    lines.push(
      zipped === 1
        ? 'The ROM here is zipped, and zipped ROMs aren’t supported yet. Unzip it, then open the folder again.'
        : `The ${zipped} ROMs here are zipped, and zipped ROMs aren’t supported yet. Unzip them, then open the folder again.`,
    );
  }
  if (other > 0) {
    lines.push(
      `${other === 1 ? 'One other file was' : `${other} other files were`} skipped; the notice above says why.`,
    );
  }
  return {
    heading: zipped + other > 0 ? 'No ROMs this app can use' : 'No ROMs found',
    lines,
  };
}

/** The grid's empty state when the filter hides every cart. */
export function noMatchText(filter: Pick<FilterState, 'systems' | 'text'>): string {
  const systems = [...filter.systems];
  const what = systems.length ? `${systems.join(' or ')} carts` : 'carts';
  const text = filter.text.trim();
  return text ? `No ${what} match “${text}”.` : `No ${what} in this folder.`;
}
