// The renderer as the rest of the app sees it (docs/ARCHITECTURE.md §6). Track A implements it over the WASM
// renderer in a pool of Workers (`web/src/render/client.ts`); track C codes against it with a stub until then.
// Owned by the lead: ask for changes in the hand-back.

import type { Crop, Settings, ShellChoice, System } from '../types';

/** Everything that decides how one cart looks. Equal specs give byte-identical output. */
export interface CartSpec {
  system: System;
  /** Exact ROM stem; the text label is made from it. */
  stem: string;
  /** `RomInfo.header` (first ≤ 0x150 bytes). */
  header: Uint8Array;
  /** Effective choice; undefined = header default (slot-mini `shell_for` with no choice). */
  shell?: ShellChoice;
  /**
   * Label: encoded label art (the stored `LabelState.art` bytes: any PNG the device accepts), `'text'` for the
   * generated text label, or `'none'` for a bare well.
   */
  label: Uint8Array | 'text' | 'none';
}

export interface Rgba {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA. */
  data: Uint8ClampedArray;
}

/** Header-derived facts, from the ported `shell.rs` / `gb.rs` (single source of truth: Rust). */
export interface HeaderFacts {
  /**
   * The default shell for this ROM with no choice, as slot-mini's `default_choice` gives it: `auto` for GBA (one
   * mould), the header outline for GB and GBC.
   */
  defaultShell: ShellChoice;
  /** The shape drawn when the outline is `auto`. */
  autoShape: 'gba' | 'notched' | 'rounded';
}

/** The index entry's `look` (art/index.rs:82-100), only when `sure`; otherwise omitted. */
export interface ArtLook {
  /** rrggbb */
  ground: string;
  band?: { colour: string; edge: 'top' | 'bottom' | 'left' | 'right'; size: number };
}

/** `real` = the support texture (`Label::full`); `logo` = the wheel logo composed by `logo_label` (make.rs:75-92). */
export type ArtKind = { kind: 'real' } | { kind: 'logo'; stem: string; look?: ArtLook };

export interface LabelProbe {
  ok: boolean;
  width: number;
  height: number;
  /** Why the device would reject it (e.g. not a PNG), when !ok. */
  reason?: string;
}

export interface RenderApi {
  /**
   * Device scale (k = 1, the device's own templates): the cart face as slot-mini draws it, with clear/glitter
   * carts flattened over the interior and board. 360×212 (GBA) or 312×337 (GB/GBC). Used for grid thumbnails.
   */
  thumbnail(spec: CartSpec): Promise<Rgba>;
  /** The `sizePx`² PNG (1000×1000 by default), transparent or on `background` (D18), encoded deterministically (brief §4.4, §5.6). */
  png(spec: CartSpec, settings: Settings): Promise<Uint8Array>;
  /**
   * Bake a label source (PNG, JPEG or WebP bytes) with a crop into an opaque PNG at `LABEL_EXPORT_SIZE[system]`.
   * Alpha is flattened onto black, as slot-mini's `Label::full` does.
   */
  bakeLabel(source: Uint8Array, system: System, crop: Crop): Promise<Uint8Array>;
  /**
   * Turn an online art image (WebP or PNG bytes) into the label PNG slot-mini would write for it
   * (port of `house_label`: `Label::full` for real labels, the logo label for logos).
   */
  labelFromArt(image: Uint8Array, system: System, art: ArtKind): Promise<Uint8Array>;
  /** Decode a PNG the way the device does, to say whether it would be accepted as a label file. */
  probeLabel(png: Uint8Array): Promise<LabelProbe>;
  headerFacts(system: System, header: Uint8Array): Promise<HeaderFacts>;
  /** Decode any supported image to RGBA at most `maxSide` on its longer side (crop UI preview). */
  decodePreview(source: Uint8Array, maxSide: number): Promise<Rgba>;
  /** Terminate the workers. */
  dispose(): void;
}

/**
 * The same operations, synchronous, for code that is already inside a Worker (the export worker builds zips and
 * renders in one place). `web/src/render/engine.ts` exports `loadEngine(): Promise<RenderEngine>`.
 */
export type RenderEngine = {
  [K in Exclude<keyof RenderApi, 'dispose'>]: (
    ...args: Parameters<RenderApi[K]>
  ) => Awaited<ReturnType<RenderApi[K]>>;
};
