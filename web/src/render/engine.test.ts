// @vitest-environment node
/// <reference types="node" />
// The WASM renderer through engine.ts: sizes, errors, and the gate-3 goldens (crates/cart-render/tests/golden)
// rendered by the WASM build instead of the native one. Needs `npm run wasm` first.

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSync } from './pkg/cart_render_wasm.js';
import { createEngine } from './engine';
import type { CartSpec, RenderEngine } from './api';
import {
  DEFAULT_CROP,
  DEFAULT_SETTINGS,
  OUTPUT_SIZES,
  LABEL_EXPORT_SIZE,
  type Settings,
  type ShellChoice,
  type System,
} from '../types';
import { makeGbaRom, makeGbRom } from '../test/roms';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const GOLDEN = here('../../../crates/cart-render/tests/golden/');

/** A minimal PNG decoder for 8-bit RGB/RGBA, non-interlaced (what the renderer writes). */
function decodePng(png: Uint8Array): { width: number; height: number; channels: number; data: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  while (at < png.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      const [depth, colour, , , interlace] = body.subarray(8);
      if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6))
        throw new Error('unsupported PNG');
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(body);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[y * stride + i - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const c = y > 0 && i >= channels ? out[(y - 1) * stride + i - channels]! : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]!;
      out[y * stride + i] = (line[i]! + pred) & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

const hexBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));

let engine: RenderEngine;
beforeAll(() => {
  initSync({ module: readFileSync(here('./pkg/cart_render_wasm_bg.wasm')) });
  engine = createEngine();
});

describe('the WASM engine', () => {
  const gba = makeGbaRom({ title: 'SYNTH', gameCode: 'BSYE' }).subarray(0, 0x150);
  const gbc = makeGbRom({ title: 'SYNTH', cgbFlag: 0xc0 }).subarray(0, 0x150);
  const spec = (system: System, header: Uint8Array, label: CartSpec['label'] = 'text'): CartSpec => ({
    system,
    stem: 'Synthetic Game (USA)',
    header,
    label,
  });

  it('draws thumbnails at the device size', () => {
    const a = engine.thumbnail(spec('GBA', gba));
    expect([a.width, a.height, a.data.length]).toEqual([360, 212, 360 * 212 * 4]);
    const b = engine.thumbnail(spec('GBC', gbc, 'none'));
    expect([b.width, b.height]).toEqual([312, 337]);
    expect(b.data).toBeInstanceOf(Uint8ClampedArray);
  });

  it('renders the 1000 px PNG, deterministically', () => {
    const shell: ShellChoice = { outline: 'notched', colour: '3060c0', finish: 'glitter' };
    const s = { ...spec('GB', gbc), shell };
    const png = engine.png(s, DEFAULT_SETTINGS);
    const { width, height, channels } = decodePng(png);
    expect([width, height, channels]).toEqual([1000, 1000, 4]);
    expect(engine.png(s, DEFAULT_SETTINGS)).toEqual(png);
    // The art host is not a render setting.
    expect(engine.png(s, { ...DEFAULT_SETTINGS, artHost: 'https://example.invalid/' })).toEqual(png);
  });

  it('renders every offered size, and snaps any other size to the nearest', () => {
    const s = spec('GBA', gba);
    for (const size of OUTPUT_SIZES) {
      const { width, height, channels } = decodePng(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: size }));
      expect([width, height, channels]).toEqual([size, size, 4]);
    }
    expect(decodePng(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: 250 })).width).toBe(256);
    expect(decodePng(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: Number.NaN })).width).toBe(1000);
  });

  it('fills the background with the colour set, and leaves it transparent by default', () => {
    const s = spec('GBA', gba);
    const clear = decodePng(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: 200 }));
    expect([...clear.data.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    const filled = decodePng(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: 200, background: '#1A2b3c' }));
    expect([filled.width, filled.channels]).toEqual([200, 4]);
    expect([...filled.data.subarray(0, 4)]).toEqual([0x1a, 0x2b, 0x3c, 255]);
    expect(filled.data.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
    // The centre is the cart, the same as on a transparent canvas.
    const mid = (100 * 200 + 100) * 4;
    expect([...filled.data.subarray(mid, mid + 4)]).toEqual([...clear.data.subarray(mid, mid + 4)]);
    // A bad colour is the default: transparent.
    expect(engine.png(s, { ...DEFAULT_SETTINGS, sizePx: 200, background: 'nope' })).toEqual(
      engine.png(s, { ...DEFAULT_SETTINGS, sizePx: 200 }),
    );
  });

  it('bakes, probes and previews labels', () => {
    const card = engine.png(spec('GBA', gba), { ...DEFAULT_SETTINGS, shadow: false });
    for (const system of ['GBA', 'GB'] as const) {
      const baked = decodePng(engine.bakeLabel(card, system, DEFAULT_CROP));
      expect([baked.width, baked.height, baked.channels]).toEqual([
        LABEL_EXPORT_SIZE[system].w,
        LABEL_EXPORT_SIZE[system].h,
        3,
      ]);
    }
    expect(engine.probeLabel(card)).toEqual({ ok: true, width: 1000, height: 1000 });
    expect(engine.probeLabel(new Uint8Array([0xff, 0xd8, 0xff]))).toEqual({
      ok: false,
      width: 0,
      height: 0,
      reason: 'a JPEG, not a PNG',
    });
    const preview = engine.decodePreview(card, 200);
    expect([preview.width, preview.height, preview.data.length]).toEqual([200, 200, 200 * 200 * 4]);
    const real = decodePng(engine.labelFromArt(card, 'GBC', { kind: 'real' }));
    expect([real.width, real.height]).toEqual([1024, 901]);
    const logo = engine.labelFromArt(card, 'GBA', {
      kind: 'logo',
      stem: 'Synthetic Game (USA)',
      look: { ground: '203040', band: { colour: 'f0c010', edge: 'top', size: 0.2 } },
    });
    expect(decodePng(logo).width).toBe(1280);
  });

  it('names the header defaults', () => {
    expect(engine.headerFacts('GBC', gbc)).toMatchObject({
      autoShape: 'rounded',
      defaultShell: { outline: 'rounded', finish: 'clear' },
    });
    expect(engine.headerFacts('GBA', gba).autoShape).toBe('gba');
  });

  it('throws errors with reasons', () => {
    expect(() => engine.bakeLabel(new Uint8Array([1, 2, 3]), 'GBA', DEFAULT_CROP)).toThrow(
      /not a PNG, JPEG or WebP/,
    );
    expect(() => engine.labelFromArt(new Uint8Array(4), 'GB', { kind: 'real' })).toThrow(/label/);
    expect(() => engine.thumbnail({ ...spec('GB', gbc), system: 'NES' as System })).toThrow(/unknown system/);
  });
});

describe('the gate-3 goldens, rendered by WASM', () => {
  const names = readdirSync(GOLDEN)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5));

  it('finds them', () => expect(names.length).toBeGreaterThanOrEqual(8));

  it.each(names)('%s', (name) => {
    const side = JSON.parse(readFileSync(GOLDEN + name + '.json', 'utf8')) as {
      system: System;
      stem: string;
      header: string;
      shell: ShellChoice | null;
      label: string;
      settings: Omit<Settings, 'artHost'>;
    };
    const label =
      side.label === 'text' || side.label === 'none'
        ? side.label
        : new Uint8Array(readFileSync(GOLDEN + side.label));
    const spec: CartSpec = {
      system: side.system,
      stem: side.stem,
      header: hexBytes(side.header),
      shell: side.shell ?? undefined,
      label,
    };
    const got = engine.png(spec, { ...side.settings, artHost: '' });
    const want = new Uint8Array(readFileSync(GOLDEN + name + '.png'));
    const a = decodePng(got).data;
    const b = decodePng(want).data;
    expect(a.length).toBe(b.length);
    let differ = 0;
    let worst = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i]! - b[i]!);
      if (d) differ++;
      worst = Math.max(worst, d);
    }
    // DECISIONS D7 / the track A brief: at most 1 level, on at most 0.01% of bytes.
    expect(worst).toBeLessThanOrEqual(1);
    expect(differ).toBeLessThanOrEqual(a.length * 0.0001);
  });
});
