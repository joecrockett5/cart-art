// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini-store/src/scan.rs (`rom_files`, `listing`, `SKIPPED_DIRS`)
// Changes: TypeScript over a `SourceDir` tree instead of `std::fs`; platform, Labels and App folders match
//   case-insensitively (FAT is case-insensitive; docs/ARCHITECTURE.md §4.1); adds slot's flat `Games/<SYS>/`
//   layout and a plain-folder layout; zipped, unknown and duplicate files are reported instead of dropped.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

import {
  asciiLower,
  cartId,
  classifyName,
  compareCodePoints,
  isHidden,
  isLabelFileName,
} from '../format/stem';
import type { LibraryRecord } from '../store/schema';
import type { SkippedFile, System } from '../types';
import { SYSTEMS } from '../types';
import type { Listing, SourceDir, SourceFile } from './source';

export type Layout = LibraryRecord['layout'];

export interface RomCandidate {
  system: System;
  stem: string;
  /** `${system}/${NFC stem}` */
  id: string;
  path: string;
  source: SourceFile;
}

export interface LabelCandidate {
  system: System;
  /** Real file name, e.g. `Pokemon Emerald.PNG`. */
  name: string;
  path: string;
  source: SourceFile;
}

export interface ScanResult {
  /** The root folder's name: the library id. */
  root: string;
  layout: Layout;
  /** Sorted by path (code points); one per cart id, the first in path order (later ones are `duplicate`). */
  roms: RomCandidate[];
  /** Sorted by path. */
  skipped: SkippedFile[];
  /** `Labels/{GBA,GB,GBC}/*.png` when the root is a slot-mini SD card (has `Labels/`). */
  labels: LabelCandidate[];
  /** `Labels/cart_shell.txt`. */
  userShells?: SourceFile;
  /** `App/slot-mini/data/cart_shell.txt`. */
  systemShells?: SourceFile;
  /**
   * The opened folder is an SD card's `Roms/` (or slot's `Games/`) itself, so the card's `Labels/` and shells beside
   * it weren't read.
   */
  romsFolder?: boolean;
}

/** Onion keeps box art and per-game config beside the ROMs (scan.rs:149). Exact names, as slot-mini compares. */
const SKIPPED_DIRS = ['Imgs', 'Images', 'media'];

/**
 * slot's `Games/GBAV/` (GBA Video) has no slot-mini equivalent. SkippedFile has no reason for "unsupported system"
 * yet, so it is reported as an unknown extension (contract change requested in the track B hand-back).
 */
const GBAV_REASON: SkippedFile['reason'] = 'unsupported-system';

const byName = (a: { name: string }, b: { name: string }) => compareCodePoints(a.name, b.name);

/** Children whose name matches `want` ignoring ASCII case, in name order. */
function named<T extends { name: string }>(entries: T[], want: string): T[] {
  return entries.filter((e) => asciiLower(e.name) === asciiLower(want)).sort(byName);
}

function systemOf(name: string): System | 'GBAV' | undefined {
  const upper = name.toUpperCase();
  if (upper === 'GBAV') return 'GBAV';
  return SYSTEMS.find((s) => s === upper);
}

interface PlatformDir {
  system: System | 'GBAV';
  dir: SourceDir;
}

async function platformDirs(dirs: SourceDir[]): Promise<PlatformDir[]> {
  const out: PlatformDir[] = [];
  for (const dir of [...dirs].sort(byName)) {
    const system = systemOf(dir.name);
    if (system) out.push({ system, dir });
  }
  return out;
}

class Collector {
  roms: RomCandidate[] = [];
  skipped: SkippedFile[] = [];

  file(f: SourceFile, folder: System | null): void {
    const c = classifyName(f.name, folder);
    switch (c.kind) {
      case 'rom':
        this.roms.push({
          system: c.system,
          stem: c.stem,
          id: cartId(c.system, c.stem),
          path: f.path,
          source: f,
        });
        break;
      case 'zipped':
        this.skipped.push({ path: f.path, reason: 'zipped' });
        break;
      case 'other':
        // Only files that look like ROMs are worth a line (Onion keeps e.g. `GBA_cache6.db` in Roms/GBA).
        if (c.romLike) this.skipped.push({ path: f.path, reason: 'unknown-extension' });
        break;
      case 'hidden':
        break;
    }
  }

  /** `rom_files`: the platform folder and one level of subfolders, skipping dotfiles and `SKIPPED_DIRS`. */
  async onion(dir: SourceDir, system: System): Promise<void> {
    const { dirs, files } = await dir.list();
    for (const f of files) this.file(f, system);
    for (const sub of dirs) {
      if (isHidden(sub.name) || SKIPPED_DIRS.includes(sub.name)) continue;
      for (const f of (await sub.list()).files) this.file(f, system);
    }
  }

  /** slot's `Games/<SYS>/`: flat. */
  async flat(dir: SourceDir, system: System): Promise<void> {
    for (const f of (await dir.list()).files) this.file(f, system);
  }

  async gbav(dir: SourceDir): Promise<void> {
    for (const f of (await dir.list()).files) {
      if (!isHidden(f.name)) this.skipped.push({ path: f.path, reason: GBAV_REASON });
    }
  }

  /** A plain folder: recursive, platform by extension; skips dot-folders and an SD card's `Labels/` and `App/`. */
  async plain(dir: SourceDir, top: boolean): Promise<void> {
    const { dirs, files } = await dir.list();
    for (const f of files) this.file(f, null);
    for (const sub of dirs) {
      if (isHidden(sub.name)) continue;
      if (top && ['labels', 'app'].includes(asciiLower(sub.name))) continue;
      await this.plain(sub, false);
    }
  }

  async walk(platforms: PlatformDir[], flat: boolean): Promise<void> {
    for (const { system, dir } of platforms) {
      if (system === 'GBAV') await this.gbav(dir);
      else if (flat) await this.flat(dir, system);
      else await this.onion(dir, system);
    }
  }
}

async function findFile(dir: SourceDir, path: string[]): Promise<SourceFile | undefined> {
  let cur: SourceDir | undefined = dir;
  for (const seg of path.slice(0, -1)) {
    if (!cur) return undefined;
    cur = named((await cur.list()).dirs, seg)[0];
  }
  if (!cur) return undefined;
  return named((await cur.list()).files, path[path.length - 1]!)[0];
}

/** Walk the opened root: detect the layout, list ROMs and skipped files, and find an SD card's `Labels/`. */
export async function scan(root: SourceDir): Promise<ScanResult> {
  const top = await root.list();
  const c = new Collector();
  let layout: Layout;
  let romsFolder = false;

  const onion = (
    await Promise.all(named(top.dirs, 'Roms').map(async (d) => platformDirs((await d.list()).dirs)))
  )
    .flat()
    .filter((p) => p.system !== 'GBAV');
  const slot = onion.length
    ? []
    : (
        await Promise.all(named(top.dirs, 'Games').map(async (d) => platformDirs((await d.list()).dirs)))
      ).flat();
  const direct = onion.length || slot.length ? [] : await platformDirs(top.dirs);

  if (onion.length) {
    layout = 'onion';
    await c.walk(onion, false);
  } else if (slot.length) {
    layout = 'slot';
    await c.walk(slot, true);
  } else if (direct.length) {
    // The `Roms/` (or `Games/`) folder itself was opened: the platform still comes from the folder.
    const isSlot = direct.some((p) => p.system === 'GBAV');
    layout = isSlot ? 'slot' : 'onion';
    await c.walk(direct, isSlot);
    romsFolder = ['roms', 'games'].includes(asciiLower(root.name));
  } else {
    layout = 'plain';
    await c.plain(root, true);
  }

  // Sorted by path so that duplicates resolve the same way every time (scan.rs `out.sort()`).
  c.roms.sort((a, b) => compareCodePoints(a.path, b.path));
  const seen = new Set<string>();
  const roms: RomCandidate[] = [];
  for (const r of c.roms) {
    if (seen.has(r.id)) c.skipped.push({ path: r.path, reason: 'duplicate' });
    else {
      seen.add(r.id);
      roms.push(r);
    }
  }
  c.skipped.sort((a, b) => compareCodePoints(a.path, b.path));

  const result: ScanResult = { root: root.name, layout, roms, skipped: c.skipped, labels: [] };
  if (romsFolder) result.romsFolder = true;

  const labelsDir = named(top.dirs, 'Labels')[0];
  if (labelsDir) {
    const { dirs, files } = await labelsDir.list();
    for (const { system, dir } of await platformDirs(dirs)) {
      if (system === 'GBAV') continue;
      for (const f of (await dir.list()).files) {
        if (isLabelFileName(f.name)) result.labels.push({ system, name: f.name, path: f.path, source: f });
      }
    }
    result.labels.sort((a, b) => compareCodePoints(a.path, b.path));
    const user = named(files, 'cart_shell.txt')[0];
    if (user) result.userShells = user;
    const system = await findFile(root, ['App', 'slot-mini', 'data', 'cart_shell.txt']);
    if (system) result.systemShells = system;
  }
  return result;
}

/**
 * Everything `scan` reads under `root`, as a `Listing` for the ingest Worker: each folder it lists and the files in
 * them. Used for a dropped folder, which is read on the main thread (only folder listings: no file is read here).
 */
export async function listForScan(root: SourceDir): Promise<Listing> {
  const dirs = new Map<string, true>();
  const files = new Map<string, SourceFile>();
  const record = (d: SourceDir): SourceDir => ({
    name: d.name,
    path: d.path,
    async list() {
      const l = await d.list();
      dirs.set(d.path, true);
      for (const f of l.files) files.set(f.path, f);
      return { dirs: l.dirs.map(record), files: l.files };
    },
  });
  await scan(record(root));
  return {
    kind: 'listing',
    root: root.name,
    dirs: [...dirs.keys()],
    files: await Promise.all([...files.values()].map(async (f) => ({ path: f.path, file: await f.file() }))),
  };
}
