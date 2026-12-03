// Derivation of `CartView`s from stored records (docs/ARCHITECTURE.md §5, §7; brief §5.2). Pure: no IndexedDB here.

import { keyOk, layered } from '../format/cartShell';
import { compareCodePoints, labelLookup } from '../format/stem';
import type { CartSource, CartView, LabelState, RomInfo, ShellChoice, ShellEdit, System } from '../types';
import type { BlobRef } from '../types';
import type { CartRecord, LibraryRecord } from './schema';

export const shellEditId = (key: string): string => `shell:${key}`;
export const labelEditId = (cartId: string): string => `label:${cartId}`;

/** What the derivation of one cart needs to know. */
export interface DeriveParts {
  /** `layered(systemShells, userShells)` of the library. */
  layered: ReadonlyMap<string, ShellChoice>;
  shellEdit: (key: string) => ShellEdit | undefined;
  labelEdit: (cartId: string) => LabelState | undefined;
  /** Blob of the imported `Labels/<SYS>/` file under a device lookup key, if any. */
  imported: (lookup: string) => BlobRef | undefined;
}

let memo: { system: string; user: string; map: Map<string, ShellChoice> } | undefined;

/**
 * The library's imported shell choices: the user file over the system file. An unreadable user file counts as
 * empty, as slot-mini's scan reads it (03-file-formats §4.2). Memoised on the two texts.
 */
export function layeredOf(library: LibraryRecord): Map<string, ShellChoice> {
  const system = library.systemShells ?? '';
  const user = library.userShellsUnreadable ? '' : (library.userShells ?? '');
  if (!memo || memo.system !== system || memo.user !== user) {
    memo = { system, user, map: layered(system, user) };
  }
  return memo.map;
}

export function toRomInfo(cart: CartRecord | RomInfo): RomInfo {
  if (!('library' in cart)) return cart;
  const { library: _library, ...rom } = cart;
  return rom;
}

function labelSourceOf(label: LabelState): CartSource {
  if (label.kind !== 'art') return 'edited';
  if (label.origin === 'online') return 'online';
  // Setting the imported label back as an explicit edit, untouched, still shows as imported.
  if (label.origin === 'sd-import' && !label.crop && label.art === label.original) return 'imported';
  return 'edited';
}

export function deriveView(cart: CartRecord | RomInfo, parts: DeriveParts): CartView {
  const rom = toRomInfo(cart);
  let shell: ShellChoice | undefined;
  let shellSource: CartSource;
  const edit = parts.shellEdit(rom.key);
  if (edit) {
    shell = edit.shell === 'default' ? undefined : edit.shell;
    shellSource = 'edited';
  } else {
    shell = parts.layered.get(rom.key);
    shellSource = shell ? 'imported' : 'default';
  }

  let label: LabelState | undefined = parts.labelEdit(rom.id);
  let labelSource: CartSource;
  const blob = parts.imported(labelLookup(rom.system, rom.stem));
  if (label) {
    labelSource = labelSourceOf(label);
  } else {
    if (blob) {
      label = { kind: 'art', origin: 'sd-import', original: blob, art: blob };
      labelSource = 'imported';
    } else {
      labelSource = 'default';
    }
  }

  const view: CartView = {
    rom,
    label,
    shellSource,
    labelSource,
    shellEditable: keyOk(rom.stem),
    hasImportedLabel: blob !== undefined,
  };
  if (shell) view.shell = shell;
  return view;
}

const SYSTEM_ORDER: Record<System, number> = { GBA: 0, GB: 1, GBC: 2 };

/** GBA, GB, GBC, then stem by code point (then path, so equal stems order deterministically). */
export function compareViews(a: CartView, b: CartView): number {
  return (
    SYSTEM_ORDER[a.rom.system] - SYSTEM_ORDER[b.rom.system] ||
    compareCodePoints(a.rom.stem, b.rom.stem) ||
    compareCodePoints(a.rom.path, b.rom.path)
  );
}
