// Label and shell rules the UI applies (brief §5.2–§5.4, ARCHITECTURE §5, 05 §2.3).

import type { CartSpec, HeaderFacts } from '../render/api';
import type { StoreApi } from '../services';
import type { CartSource, CartView, Finish, LabelState, Outline, ShellChoice, ShellEdit } from '../types';

/**
 * Fetching online never replaces a label the user brought (an upload or an SD-card import) without asking
 * (brief §5.4; 04 §5.5). Text, cleared, online and missing labels are replaced straight away.
 */
export function needsReplaceConfirm(label: LabelState | undefined): boolean {
  return label?.kind === 'art' && (label.origin === 'upload' || label.origin === 'sd-import');
}

export function labelSummary(label: LabelState | undefined): string {
  if (!label) return 'Text label (automatic)';
  switch (label.kind) {
    case 'text':
      return 'Text label';
    case 'none':
      return 'No label (cleared)';
    case 'art':
      switch (label.origin) {
        case 'sd-import':
          return label.crop ? 'SD card label, re-cropped' : 'SD card label';
        case 'upload':
          return 'Your image';
        case 'online':
          return label.crop ? 'Online label, re-cropped' : 'Online label';
      }
  }
}

export const SOURCE_TEXT: Record<CartSource, string> = {
  default: 'Default',
  imported: 'Imported',
  online: 'Online',
  edited: 'Edited',
};

/** What the renderer gets for a cart's label (`CartSpec.label`). No label = the automatic text label. */
export async function labelBytes(store: StoreApi, label: LabelState | undefined): Promise<CartSpec['label']> {
  if (!label || label.kind === 'text') return 'text';
  if (label.kind === 'none') return 'none';
  return store.getBlob(label.art);
}

export async function specOf(store: StoreApi, view: CartView): Promise<CartSpec> {
  return {
    system: view.rom.system,
    stem: view.rom.stem,
    header: view.rom.header,
    shell: view.shell,
    label: await labelBytes(store, view.label),
  };
}

/** A key that changes whenever the cart would look different (thumbnail cache, preview debounce). */
export function lookKey(view: CartView): string {
  const s = view.shell ? `${view.shell.outline} ${view.shell.colour} ${view.shell.finish}` : 'auto';
  const l = !view.label ? 'auto' : view.label.kind === 'art' ? `art:${view.label.art}` : view.label.kind;
  return `${view.rom.id}|${s}|${l}`;
}

/** The choice being shown: the effective one, or the header default when there is none. */
export function currentChoice(view: CartView, facts: HeaderFacts | undefined): ShellChoice {
  if (view.shell) return view.shell;
  if (facts) return { ...facts.defaultShell, outline: 'auto' };
  return { outline: 'auto', colour: view.rom.system === 'GBA' ? '35353a' : '9a978f', finish: 'solid' };
}

export type ShellAction =
  | { type: 'preset'; colour: string; finish: Finish }
  | { type: 'colour'; colour: string }
  | { type: 'finish'; finish: Finish }
  | { type: 'outline'; outline: Outline }
  /** The header default colour and finish, keeping a non-auto shape (the device's "Auto" chip, 05 §2.3). */
  | { type: 'automatic' }
  /** Back to the header default entirely (`ShellEdit.shell = 'default'`). */
  | { type: 'default' };

/**
 * The edit an action makes for one cart. Presets set colour and finish and keep the shape; custom colours change
 * only the colour; finish and shape change only themselves, pinning the header colour if the cart was automatic.
 * GBA carts have no shape: their outline is always `auto`.
 */
export function shellEditFor(
  action: ShellAction,
  view: CartView,
  facts: HeaderFacts | undefined,
): ShellEdit | null {
  const cur = currentChoice(view, facts);
  const gba = view.rom.system === 'GBA';
  const outline: Outline = gba ? 'auto' : cur.outline;
  switch (action.type) {
    case 'preset':
      return { shell: { outline, colour: action.colour, finish: action.finish } };
    case 'colour':
      return { shell: { outline, colour: action.colour, finish: cur.finish } };
    case 'finish':
      return { shell: { outline, colour: cur.colour, finish: action.finish } };
    case 'outline':
      if (gba) return null;
      return { shell: { outline: action.outline, colour: cur.colour, finish: cur.finish } };
    case 'automatic': {
      if (outline === 'auto' || !facts) return { shell: 'default' };
      return { shell: { outline, colour: facts.defaultShell.colour, finish: facts.defaultShell.finish } };
    }
    case 'default':
      return { shell: 'default' };
  }
}

/** Other carts that share this cart's shell line (same NFC key on another system, DECISIONS D13). */
export function sharedWith(view: CartView, all: readonly CartView[]): CartView[] {
  return all.filter((v) => v.rom.key === view.rom.key && v.rom.id !== view.rom.id);
}

/** Merge updated views into the list by id. */
export function mergeViews(views: readonly CartView[], updated: readonly CartView[]): CartView[] {
  if (updated.length === 0) return views as CartView[];
  const byId = new Map(updated.map((v) => [v.rom.id, v]));
  return views.map((v) => byId.get(v.rom.id) ?? v);
}

export const KEY_NOT_OK =
  "This file name can't have a shell line in cart_shell.txt (it starts or ends with a space, starts with #, ; or [, or contains =), so its shell can't be changed. Labels still work.";
