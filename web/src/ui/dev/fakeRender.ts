// A stand-in RenderApi for track C (the real one is track A's WASM worker pool). It draws a simple cart in the
// shell colour with OffscreenCanvas where it exists, so the UI can be built and screenshotted; it is not the
// renderer and matches nothing pixel for pixel.

import type { CartSpec, HeaderFacts, LabelProbe, RenderApi, Rgba } from '../../render/api';
import type { Crop, Settings, ShellChoice, System } from '../../types';
import { LABEL_EXPORT_SIZE, backgroundColour, outputSize } from '../../types';
import { cropRect, frameAspect } from '../crop';

const DEVICE: Record<System, { w: number; h: number }> = {
  GBA: { w: 360, h: 212 },
  GB: { w: 312, h: 337 },
  GBC: { w: 312, h: 337 },
};

/** slot-mini's label boxes (cart.rs:36-52). */
const BOX = {
  gba: { x: 48, y: 50, w: 264, h: 136 },
  notched: { x: 44, y: 95, w: 223, h: 199 },
  rounded: { x: 45, y: 110, w: 223, h: 199 },
};

const GBA_EXACT: Record<string, ShellChoice> = {
  AXV: { outline: 'auto', colour: 'c2332e', finish: 'clear' },
  AXP: { outline: 'auto', colour: '2f5cc0', finish: 'clear' },
  BPE: { outline: 'auto', colour: '399c3c', finish: 'clear' },
  BPR: { outline: 'auto', colour: 'd85224', finish: 'solid' },
  BPG: { outline: 'auto', colour: '63b044', finish: 'solid' },
  U3I: { outline: 'auto', colour: 'd9dbd8', finish: 'clear' },
  V49: { outline: 'auto', colour: 'a9513b', finish: 'solid' },
  KYGE: { outline: 'auto', colour: '2f8f4e', finish: 'solid' },
  RZW: { outline: 'auto', colour: '5f6264', finish: 'clear' },
};
const GB_CODES: Record<string, { colour: string; finish: ShellChoice['finish'] }> = {
  AAU: { colour: 'b38b3a', finish: 'solid' },
  AAX: { colour: 'a9aaa7', finish: 'solid' },
  BYT: { colour: '86b9bf', finish: 'glitter' },
  KTN: { colour: 'ec94b4', finish: 'clear' },
  KCE: { colour: '1f9fb6', finish: 'clear' },
  VPH: { colour: 'e2b413', finish: 'solid' },
};

const text = (h: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...h.subarray(at, at + n)).replace(/\0.*$/, '');

export function fakeHeaderFacts(system: System, header: Uint8Array): HeaderFacts {
  if (system === 'GBA') {
    const code = text(header, 0xac, 4);
    const s = GBA_EXACT[code] ?? GBA_EXACT[code.slice(0, 3)];
    if (s) return { defaultShell: s, autoShape: 'gba' };
    if (code.startsWith('M'))
      return { defaultShell: { outline: 'auto', colour: 'c6c6c9', finish: 'solid' }, autoShape: 'gba' };
    return { defaultShell: { outline: 'auto', colour: '35353a', finish: 'solid' }, autoShape: 'gba' };
  }
  const cgb = header[0x143] ?? 0;
  const shape = cgb === 0xc0 ? 'rounded' : 'notched';
  const code = cgb ? text(header, 0x13f, 4) : '';
  const title = text(header, 0x134, 16);
  const byCode = GB_CODES[code.slice(0, 3)];
  const base =
    byCode ??
    (title.startsWith('POKEMON RED')
      ? { colour: 'c0282c', finish: 'solid' as const }
      : title.startsWith('POKEMON BLU')
        ? { colour: '2b3a88', finish: 'solid' as const }
        : title.startsWith('POKEMON YEL')
          ? { colour: 'e9a826', finish: 'solid' as const }
          : cgb === 0xc0
            ? { colour: '7c7a8a', finish: 'clear' as const }
            : cgb === 0x80
              ? { colour: '333031', finish: 'solid' as const }
              : { colour: '9a978f', finish: 'solid' as const });
  return { defaultShell: { outline: shape, ...base }, autoShape: shape };
}

const hasCanvas = (): boolean =>
  typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';

function hex(c: string): string {
  return `#${c}`;
}

function shapeOf(spec: CartSpec): 'gba' | 'notched' | 'rounded' {
  if (spec.system === 'GBA') return 'gba';
  const facts = fakeHeaderFacts(spec.system, spec.header);
  const o = spec.shell?.outline ?? 'auto';
  return o === 'auto' ? facts.autoShape : o;
}

function outlinePath(
  ctx: OffscreenCanvasRenderingContext2D,
  shape: 'gba' | 'notched' | 'rounded',
  w: number,
  h: number,
) {
  ctx.beginPath();
  if (shape === 'gba') {
    ctx.roundRect(4, 8, w - 8, h - 10, [18, 18, 10, 10]);
  } else if (shape === 'notched') {
    ctx.moveTo(10, 4);
    ctx.lineTo(w - 34, 4);
    ctx.lineTo(w - 8, 30);
    ctx.lineTo(w - 8, h - 14);
    ctx.quadraticCurveTo(w - 8, h - 4, w - 18, h - 4);
    ctx.lineTo(10, h - 4);
    ctx.quadraticCurveTo(4, h - 4, 4, h - 14);
    ctx.lineTo(4, 10);
    ctx.closePath();
  } else {
    ctx.roundRect(4, 4, w - 8, h - 8, [14, 14, 40, 14]);
  }
}

async function bitmapOf(bytes: Uint8Array): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes as BlobPart]));
}

function wrap(ctx: OffscreenCanvasRenderingContext2D, s: string, maxW: number): string[] {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}

async function drawFace(spec: CartSpec): Promise<OffscreenCanvas> {
  const { w, h } = DEVICE[spec.system];
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const facts = fakeHeaderFacts(spec.system, spec.header);
  const shell = spec.shell ?? facts.defaultShell;
  const shape = shapeOf(spec);
  outlinePath(ctx, shape, w, h);
  ctx.save();
  ctx.clip();
  if (shell.finish !== 'solid') {
    // A board behind clear shells.
    ctx.fillStyle = '#1f5130';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c9a227';
    for (let x = 20; x < w; x += 18) ctx.fillRect(x, h - 40, 8, 30);
    ctx.globalAlpha = 0.8;
  }
  ctx.fillStyle = hex(shell.colour);
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  if (shell.finish === 'glitter') {
    let x = 7;
    for (let i = 0; i < 260; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      ctx.fillStyle = i % 3 ? 'rgba(255,255,255,0.7)' : 'rgba(255,240,180,0.8)';
      ctx.fillRect(x % w, (x >> 8) % h, 2, 2);
    }
  }
  // Ridges.
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let i = 0; i < 5; i++)
    ctx.fillRect(w / 2 - 50 + i * 22, shape === 'gba' ? 18 : 22, 12, shape === 'gba' ? 22 : 50);
  const box = BOX[shape];
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(box.x - 4, box.y - 4, box.w + 8, box.h + 8);
  if (spec.label === 'none') {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(box.x, box.y, box.w, box.h);
  } else if (spec.label === 'text') {
    ctx.fillStyle = '#f2efe6';
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = '#222';
    ctx.font = `bold ${spec.system === 'GBA' ? 22 : 24}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrap(ctx, spec.stem.replace(/\s*[([].*$/, '') || spec.stem, box.w - 20);
    lines.forEach((l, i) =>
      ctx.fillText(l, box.x + box.w / 2, box.y + box.h / 2 + (i - (lines.length - 1) / 2) * 28, box.w - 16),
    );
  } else {
    try {
      const bmp = await bitmapOf(spec.label);
      const r = cropRect({ zoom: 1, cx: 0.5, cy: 0.5 }, bmp.width, bmp.height, box.w / box.h);
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h, box.x, box.y, box.w, box.h);
      bmp.close();
    } catch {
      ctx.fillStyle = '#900';
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  outlinePath(ctx, shape, w, h);
  ctx.stroke();
  return c;
}

function plainRgba(spec: CartSpec): Rgba {
  const { w, h } = DEVICE[spec.system];
  const shell = spec.shell ?? fakeHeaderFacts(spec.system, spec.header).defaultShell;
  const n = parseInt(shell.colour, 16);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = (n >> 16) & 0xff;
    data[i * 4 + 1] = (n >> 8) & 0xff;
    data[i * 4 + 2] = n & 0xff;
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

/** A 1×1 transparent PNG, for environments without a canvas (unit tests). */
export const TINY_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (ch) => ch.charCodeAt(0),
);

async function encode(c: OffscreenCanvas): Promise<Uint8Array> {
  const blob = await c.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A generated label image (gradient, shapes and a word), standing in for imported or online art. */
export async function makeLabelPng(seed: string, system: System, word: string): Promise<Uint8Array> {
  if (!hasCanvas()) return TINY_PNG;
  const { w, h } = system === 'GBA' ? { w: 1280, h: 661 } : { w: 1024, h: 901 };
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  let x = 0;
  for (const ch of seed) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = x % 360;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${hue} 70% 45%)`);
  g.addColorStop(1, `hsl(${(hue + 80) % 360} 70% 25%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 12; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    ctx.fillStyle = `hsla(${(hue + i * 30) % 360} 80% 70% / 0.35)`;
    ctx.beginPath();
    ctx.arc(x % w, (x >> 10) % h, 40 + (x % 120), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(h / 6)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(word, w / 2, h / 2, w - 80);
  return encode(c);
}

export function createFakeRender(opts: { latencyMs?: number } = {}): RenderApi {
  const latency = opts.latencyMs ?? 15;
  return {
    async thumbnail(spec) {
      await delay(latency);
      if (!hasCanvas()) return plainRgba(spec);
      const c = await drawFace(spec);
      const img = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      return { width: img.width, height: img.height, data: img.data };
    },
    async png(spec: CartSpec, settings: Settings) {
      await delay(latency * 4);
      if (!hasCanvas()) return TINY_PNG;
      const face = await drawFace(spec);
      const size = outputSize(settings.sizePx);
      const out = new OffscreenCanvas(size, size);
      const ctx = out.getContext('2d')!;
      const bg = backgroundColour(settings.background);
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, size, size);
      }
      const pad = Math.round((settings.paddingPx * size) / 1000);
      const F = Math.round((settings.fillPercent / 100) * (size - 2 * pad));
      const s = F / Math.max(face.width, face.height);
      const w = Math.round(face.width * s);
      const h = Math.round(face.height * s);
      if (settings.shadow && settings.shadowStrength > 0) {
        ctx.shadowColor = `rgba(0,0,0,${settings.shadowStrength / 100})`;
        ctx.shadowBlur = 0.04 * F;
        ctx.shadowOffsetY = Math.round(0.012 * F);
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(face, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
      return encode(out);
    },
    async bakeLabel(source: Uint8Array, system: System, crop: Crop) {
      await delay(latency * 2);
      if (!hasCanvas()) return TINY_PNG;
      const bmp = await bitmapOf(source);
      const size = LABEL_EXPORT_SIZE[system];
      const r = cropRect(crop, bmp.width, bmp.height, frameAspect(system));
      const c = new OffscreenCanvas(size.w, size.h);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h, 0, 0, size.w, size.h);
      bmp.close();
      return encode(c);
    },
    async labelFromArt(image: Uint8Array) {
      return image;
    },
    async probeLabel(png: Uint8Array): Promise<LabelProbe> {
      const ok = png[0] === 0x89 && png[1] === 0x50;
      return ok ? { ok, width: 0, height: 0 } : { ok, width: 0, height: 0, reason: 'not a PNG' };
    },
    async headerFacts(system, header) {
      return fakeHeaderFacts(system, header);
    },
    async decodePreview(source: Uint8Array, maxSide: number): Promise<Rgba> {
      if (!hasCanvas()) throw new Error('no image decoder here');
      const bmp = await bitmapOf(source);
      const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k));
      const h = Math.max(1, Math.round(bmp.height * k));
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const img = ctx.getImageData(0, 0, w, h);
      return { width: w, height: h, data: img.data };
    },
    dispose() {},
  };
}
