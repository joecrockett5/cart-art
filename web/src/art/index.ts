// Ported from slot-mini (https://github.com/joecrockett5/slot-mini) at 57fa101:
//   crates/slot-mini/src/art/index.rs (itself copied from slot at e66715d: crates/slot/src/art/index.rs)
//   and `Band::parse` from crates/slot-mini-ui/src/house_label.rs:142-155
// Changes: TypeScript translation. The JSON object is walked in byte-sorted key order, as serde_json's BTreeMap
//   does (slot-mini builds serde_json without `preserve_order`), so a slug's `crcs` alias overrides a top-level CRC
//   key exactly as on the device (docs/research/04-art-service.md §1.3). `look` becomes the renderer contract's
//   `ArtLook` (colours as rrggbb strings). The CRC map is keyed by the u32 value.
// Copyright (C) Brandon Kowalski, slot and slot-mini contributors. GPL-3.0-or-later.

import type { ArtLook } from '../render/api';
import { compareCodePoints } from '../export/names';

export interface ArtEntry {
  /** `support-texture`: the scanned label. */
  real?: string;
  /** `wheel`: the logo. */
  logo?: string;
  look?: ArtLook;
}

export interface ArtIndex {
  get(crc: number): ArtEntry | undefined;
  /** CRCs the index knows (keys and aliases). */
  readonly size: number;
}

type Json = unknown;
const isObject = (v: Json): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** serde_json `value[key]`: Null for a missing key or a non-object. */
const at = (v: Json, key: string): Json => (isObject(v) && Object.hasOwn(v, key) ? v[key] : null);

/** `crc_of`: exactly 8 bytes, parsed by `u32::from_str_radix(key, 16)` (which takes a leading `+`). */
export function crcOfKey(key: string): number | undefined {
  if (!/^(?:\+[0-9A-Fa-f]{7}|[0-9A-Fa-f]{8})$/.test(key)) return undefined;
  return parseInt(key, 16) >>> 0;
}

function rgb(v: Json): string | undefined {
  if (typeof v !== 'string' || !/^[0-9A-Fa-f]{6}$/.test(v)) return undefined;
  return v.toLowerCase();
}

const EDGES = new Set(['top', 'bottom', 'left', 'right']);

function look(raw: Json): ArtLook | undefined {
  if (at(raw, 'sure') !== true) return undefined;
  const ground = rgb(at(raw, 'ground'));
  if (ground === undefined) return undefined;
  const b = at(raw, 'band');
  if (b === null) return { ground };
  const rawSize = at(b, 'size');
  if (typeof rawSize !== 'number') return undefined;
  const size = Math.fround(rawSize); // `as f32`
  if (!(size > 0 && size < 0.5)) return undefined;
  const edge = at(b, 'edge');
  if (typeof edge !== 'string') return undefined;
  const colour = rgb(at(b, 'colour'));
  if (colour === undefined || !EDGES.has(edge)) return undefined;
  return { ground, band: { colour, edge: edge as 'top' | 'bottom' | 'left' | 'right', size } };
}

function entry(raw: Json): ArtEntry {
  const path = (k: string) => {
    const v = at(raw, k);
    return typeof v === 'string' ? v : undefined;
  };
  const out: ArtEntry = {};
  const real = path('support-texture');
  const logo = path('wheel');
  const l = look(at(raw, 'look'));
  if (real !== undefined) out.real = real;
  if (logo !== undefined) out.logo = logo;
  if (l !== undefined) out.look = l;
  return out;
}

/** `ArtIndex::parse`: null unless the text is a JSON object. */
export function parseIndex(json: string): ArtIndex | null {
  let value: Json;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isObject(value)) return null;
  const byCrc = new Map<number, ArtEntry>();
  // Not `Object.keys` order: JS lists integer-like keys (e.g. "12345678") first.
  for (const key of Object.keys(value).sort(compareCodePoints)) {
    const raw = value[key];
    const e = entry(raw);
    const crcs: number[] = [];
    const own = crcOfKey(key);
    if (own !== undefined) crcs.push(own);
    const list = at(raw, 'crcs');
    if (Array.isArray(list)) {
      for (const c of list) {
        const crc = typeof c === 'string' ? crcOfKey(c) : undefined;
        if (crc !== undefined) crcs.push(crc);
      }
    }
    for (const crc of crcs) byCrc.set(crc, e);
  }
  return { get: (crc) => byCrc.get(crc >>> 0), size: byCrc.size };
}
