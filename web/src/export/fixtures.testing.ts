// Synthetic carts for export and art tests: headers from the synthetic ROM helpers, no ROM files.

import { keyOk } from '../format/cartShell';
import { makeGbRom, makeGbaRom } from '../test/roms';
import type { CartView, LabelState, RomInfo, ShellChoice, System } from '../types';

export function rom(system: System, stem: string, extra: Partial<RomInfo> = {}): RomInfo {
  const bytes = system === 'GBA' ? makeGbaRom() : makeGbRom({ cgbFlag: system === 'GBC' ? 0x80 : undefined });
  const key = stem.normalize('NFC');
  return {
    id: `${system}/${key}`,
    system,
    stem,
    key,
    path: `Roms/${system}/${stem}.${system.toLowerCase()}`,
    size: bytes.length,
    lastModified: 0,
    header: bytes.slice(0, system === 'GBA' ? 0xc0 : 0x150),
    title: 'SYNTHETIC',
    gameCode: 'ZZZE',
    ...extra,
  };
}

export function view(r: RomInfo, label?: LabelState, shell?: ShellChoice): CartView {
  return {
    rom: r,
    shell,
    label,
    shellSource: shell ? 'edited' : 'default',
    labelSource: label?.kind === 'art' ? (label.origin === 'online' ? 'online' : 'imported') : 'default',
    shellEditable: keyOk(r.stem),
    hasImportedLabel: label?.kind === 'art' && label.origin === 'sd-import',
  };
}

/** A fake PNG-ish payload that names what it stands for (tests compare bytes, never decode them). */
export function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
