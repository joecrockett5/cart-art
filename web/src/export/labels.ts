// The slot-format `Labels/` write-back (brief §5.5, docs/ARCHITECTURE.md §8, docs/research/03-file-formats.md §4.8,
// §5). Pure planning: which label files go into the zip under which names, the new `Labels/cart_shell.txt`, and
// what the user must be told. The bytes are read and zipped by `client.ts` and the export Worker.
//
// `buildCartShell` follows slot-mini's `cart_shell::write_choice` (crates/slot-mini-store/src/cart_shell.rs:118-142
// at 57fa101) over the imported user file, through the ported `setLine`; it is new code, not a port.

import type { ImportedLabelRecord, LibraryRecord } from '../store/schema';
import type { BlobRef, CartView, ShellEdit } from '../types';
import { choices, keyOk, setLine, shellKey, toValue } from '../format/cartShell';
import {
  CART_SHELL_ENTRY,
  byPlatformThenStem,
  compareCodePoints,
  isAscii,
  labelEntryName,
  labelLookup,
} from './names';

export interface ShellLineEdit {
  /** NFC key (`cart_shell::key`). */
  key: string;
  edit: ShellEdit;
}

/**
 * `Labels/cart_shell.txt` after the edits, in the order given: a choice writes `toValue`; `'default'` writes
 * `auto` when the system file has a choice for the key (so it is overridden), otherwise removes the line. Lines for
 * keys that were not edited are kept byte for byte (`ini::set`). Keys must pass `keyOk`.
 */
export function buildCartShell(userText: string, systemText: string, edits: ShellLineEdit[]): string {
  const system = choices(systemText);
  let text = userText;
  for (const { key, edit } of edits) {
    const value = edit.shell !== 'default' ? toValue(edit.shell) : system.has(shellKey(key)) ? 'auto' : null;
    text = setLine(text, key, value);
  }
  return text;
}

export interface LabelsInput {
  library: LibraryRecord;
  /** Every cart of the library (`StoreApi.load(...).views`). */
  views: CartView[];
  /** Shell edits by NFC key (the `edits` store). */
  shellEdits: Map<string, ShellEdit>;
  /** The card's `Labels/<SYS>/*.png` files found on import. */
  importedLabels: ImportedLabelRecord[];
}

export interface LabelFile {
  id: string;
  /** `Labels/<SYS>/<file>` */
  name: string;
  blob: BlobRef;
}

export interface LabelsPlan {
  /** The new `Labels/cart_shell.txt`, or null when no shell is written. */
  shellText: string | null;
  files: LabelFile[];
  skipped: { id: string; reason: string }[];
  warnings: string[];
}

export const NOT_KEY_OK =
  "its file name can't have a line in cart_shell.txt (it starts or ends with a space, starts with #, ; or [, " +
  'or contains =), so its shell was not exported';

export function planLabels(input: LabelsInput): LabelsPlan {
  const { library } = input;
  const views = [...input.views].sort((a, b) => byPlatformThenStem(a.rom, b.rom));
  const imported = new Map(input.importedLabels.map((r) => [r.lookup, r]));
  const plan: LabelsPlan = { shellText: null, files: [], skipped: [], warnings: [] };

  // ---- cart_shell.txt: every edited key that belongs to a cart, in platform-then-stem order of its first cart.
  const edits: ShellLineEdit[] = [];
  const seenKeys = new Set<string>();
  for (const v of views) {
    const edit = input.shellEdits.get(v.rom.key);
    if (!edit || seenKeys.has(v.rom.key)) continue;
    seenKeys.add(v.rom.key);
    if (!keyOk(v.rom.key)) {
      for (const w of views)
        if (w.rom.key === v.rom.key) plan.skipped.push({ id: w.rom.id, reason: NOT_KEY_OK });
      continue;
    }
    edits.push({ key: v.rom.key, edit });
  }
  if (edits.length > 0) {
    if (library.userShellsUnreadable) {
      plan.warnings.push(
        "The card's Labels/cart_shell.txt isn't valid UTF-8, so shell changes were not exported " +
          '(writing it would destroy the file). Fix or remove it on the card and open the folder again.',
      );
    } else {
      plan.shellText = buildCartShell(library.userShells ?? '', library.systemShells ?? '', edits);
    }
  }

  // ---- label files: every cart whose label is art, under the name the device pairs it by.
  const usedLookups = new Map<string, string>();
  const nonAscii: string[] = [];
  for (const v of views) {
    const { rom, label } = v;
    const lookup = labelLookup(rom.system, rom.stem);
    const onCard = imported.get(lookup);
    if (!label || label.kind !== 'art') {
      if (label && onCard) {
        const want = label.kind === 'text' ? 'show the text label' : 'leave the label empty';
        plan.warnings.push(
          `${rom.id}: the card still has ${labelEntryName(rom.system, onCard.name)}, and a zip can't delete files. ` +
            `Delete it on the card to ${want}.`,
        );
      }
      continue;
    }
    const other = usedLookups.get(lookup);
    if (other !== undefined) {
      plan.skipped.push({
        id: rom.id,
        reason: `its label would have the same file name as ${other}'s (the device ignores case)`,
      });
      continue;
    }
    usedLookups.set(lookup, rom.id);
    // Replace the card's own file in place when there is one; otherwise use the ROM's spelling.
    const file = onCard ? onCard.name : `${rom.stem}.png`;
    plan.files.push({ id: rom.id, name: labelEntryName(rom.system, file), blob: label.art });
    if (!isAscii(file)) nonAscii.push(file);
  }
  if (nonAscii.length > 0) {
    nonAscii.sort(compareCodePoints);
    const some = nonAscii.slice(0, 3).join(', ') + (nonAscii.length > 3 ? ', …' : '');
    plan.warnings.push(
      `${nonAscii.length} label file name${nonAscii.length === 1 ? ' has' : 's have'} non-ASCII characters (${some}). ` +
        'The device pairs a label with its ROM only when both names use the same Unicode form (NFC or NFD); ' +
        'if a label does not show, copy the ROM and the label to the card with the same tool.',
    );
  }
  return plan;
}

export { CART_SHELL_ENTRY };
