// Shared contracts between the tracks (docs/ARCHITECTURE.md §3). Owned by the lead: tracks import from here and
// ask for changes in their hand-back rather than editing it.

/** The three systems slot-mini knows. The platform comes from the folder, never from the header (ARCHITECTURE §4.1). */
export type System = 'GBA' | 'GB' | 'GBC';
export const SYSTEMS: readonly System[] = ['GBA', 'GB', 'GBC'];

/** `cart_shell.txt` outline word. `auto` means "from the header" (GB/GBC only; ignored for GBA). */
export type Outline = 'auto' | 'notched' | 'rounded';
/** The outline actually drawn. */
export type Shape = 'gba' | 'notched' | 'rounded';
export type Finish = 'solid' | 'clear' | 'glitter';

/** One `cart_shell.txt` value: `<outline> <rrggbb> <finish>`, colour as 6 lower-case hex digits, no `#`. */
export interface ShellChoice {
  outline: Outline;
  colour: string;
  finish: Finish;
}

/** A ROM file found by ingest. Identity is `id`; everything else is read from the file. */
export interface RomInfo {
  /** `${system}/${key}`: unique within a library (two files that collide are reported, the first wins). */
  id: string;
  system: System;
  /** File name without its last extension, exact code points (never trimmed or normalised). */
  stem: string;
  /** `stem.normalize('NFC')`: the `cart_shell.txt` key, shared across systems. */
  key: string;
  /** Path relative to the opened root, `/`-separated, as `webkitRelativePath` gives it. */
  path: string;
  size: number;
  lastModified: number;
  /** First min(size, 0x150) bytes. The renderer derives class, code and default shell from these. */
  header: Uint8Array;
  /** Parsed for display, filter and sort only. GBA: 0xA0 title / 0xAC code; GB: 0x134 title, 0x13F code. */
  title: string;
  gameCode: string;
  /** GB/GBC 0x143, GBA undefined. */
  cgbFlag?: number;
  /** CRC32 of the whole file, 8 lower-case hex digits. Absent until the background CRC pass reaches this ROM. */
  crc?: string;
  /** GBA `header_clean` failed, or the GB header checksum is wrong: shown as a warning only, never rejected. */
  headerWarning?: string;
}

/** Files found by ingest that are not carts but are worth telling the user about. */
export interface SkippedFile {
  path: string;
  /** `unsupported-system`: a known system the device has but this app does not draw (slot's `Games/GBAV/`). */
  reason: 'zipped' | 'unknown-extension' | 'unsupported-system' | 'duplicate' | 'unreadable' | 'not-a-png';
}

/** Crop of a label source into the well's aspect. zoom 1 = cover; centre is normalised (0–1) in the source. */
export interface Crop {
  zoom: number;
  cx: number;
  cy: number;
}
export const DEFAULT_CROP: Crop = { zoom: 1, cx: 0.5, cy: 0.5 };

/** SHA-256 hex of a blob in the `blobs` store (content-addressed). */
export type BlobRef = string;

export type LabelOrigin = 'sd-import' | 'upload' | 'online';

/**
 * A cart's label (ARCHITECTURE §5). `art` is what the renderer and the `Labels/` export use, byte for byte:
 * - untouched import or online fetch: `art === original`;
 * - after a crop: `art` is the bake of `original` at the export size (1280×659 / 1024×914), opaque.
 */
export type LabelState =
  | { kind: 'art'; origin: LabelOrigin; original: BlobRef; crop?: Crop; art: BlobRef }
  /** "Use text label": the generated text label, even if an imported label exists. */
  | { kind: 'text' }
  /** "Clear": no label at all (bare well). */
  | { kind: 'none' };

/** What the user changed, persisted per cart. Absent fields mean "not edited". */
export interface ShellEdit {
  /** A choice, or `'default'` = the header default (overrides any imported line; exports as `auto`/removal). */
  shell: ShellChoice | 'default';
}

/** Where the cart's current look comes from, for the badge in the grid (brief §5.2). */
export type CartSource = 'default' | 'imported' | 'online' | 'edited';

/** Everything the UI needs to show and render one cart. Derived; not stored as such. */
export interface CartView {
  rom: RomInfo;
  /** Effective shell choice: edit ?? imported layered choice ?? undefined (= header default). */
  shell?: ShellChoice;
  label: LabelState | undefined;
  shellSource: CartSource;
  labelSource: CartSource;
  /** `keyOk(stem)`: false disables shell editing (it could never be written to `cart_shell.txt`). */
  shellEditable: boolean;
  /** The SD card had a `Labels/<SYS>/` file for this cart ("Reset to imported" goes back to it). */
  hasImportedLabel: boolean;
}

/** Global settings (brief §4.4), saved locally. */
export interface Settings {
  /** Side of the square PNG in px: one of `OUTPUT_SIZES`, default 1000 (DECISIONS D15). */
  sizePx: number;
  /** Longer side of the cart as a percentage of the inner canvas: 50–100, default 90. */
  fillPercent: number;
  /** Margin on each side before `fillPercent` applies, in px at 1000 (scaled with `sizePx`): 0–200, default 0. */
  paddingPx: number;
  shadow: boolean;
  /** 0–100, default 40. */
  shadowStrength: number;
  /** Colour behind the cart, `#rrggbb` in lower case; '' = transparent, the default (DECISIONS D18). */
  background: string;
  /** Art host base URL, normalised with a trailing `/`; '' = online labels off. */
  artHost: string;
}
export const DEFAULT_SETTINGS: Settings = {
  sizePx: 1000,
  fillPercent: 90,
  paddingPx: 0,
  shadow: true,
  shadowStrength: 40,
  background: '',
  artHost: import.meta.env.VITE_ART_HOST ?? '',
};

/** The default and largest output canvas size (brief §4.4). */
export const OUTPUT_SIZE = 1000;

/** The PNG sizes the app offers, largest first (DECISIONS D15; `SMALLER_SIZES` in crates/cart-render/tests/scale.rs). */
export const OUTPUT_SIZES: readonly number[] = [1000, 800, 600, 512, 400, 300, 256, 200];

/** A stored or typed size as one the app offers: the nearest of `OUTPUT_SIZES`, or 1000 if it isn't a number. */
export function outputSize(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return OUTPUT_SIZE;
  return OUTPUT_SIZES.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best));
}

/**
 * Typed or stored background text as the setting holds it: '' (transparent) for empty, otherwise `#rrggbb` in
 * lower case. Takes `rgb` or `rrggbb`, with or without `#`, any case, surrounding space ignored; null if it is
 * not a colour.
 */
export function backgroundColour(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/^#/, '').toLowerCase();
  if (t === '') return '';
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  if (/^[0-9a-f]{3}$/.test(t)) return `#${[...t].map((c) => c + c).join('')}`;
  return null;
}

/** Baked label sizes: the exact well aspect, so the device's own cover-fit is a no-op (DECISIONS D6). */
export const LABEL_EXPORT_SIZE: Record<System, { w: number; h: number }> = {
  GBA: { w: 1280, h: 659 },
  GB: { w: 1024, h: 914 },
  GBC: { w: 1024, h: 914 },
};
