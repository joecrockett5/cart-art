// Crop maths for the label editor (docs/research/05-studio-ux.md §4.2, ARCHITECTURE §5): zoom 1 = cover at the
// well's aspect, up to 4×; the centre is normalised (0–1) in the source and clamped so the frame stays inside it.

import type { Crop, System } from '../types';
import { DEFAULT_CROP, LABEL_EXPORT_SIZE } from '../types';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

/** The frame aspect (w / h) a crop is taken at: the baked label size, i.e. the device well (DECISIONS D6). */
export function frameAspect(system: System): number {
  const s = LABEL_EXPORT_SIZE[system];
  return s.w / s.h;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const clampZoom = (z: number): number =>
  Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MIN_ZOOM;

/** Size in source pixels of the crop frame at `zoom` (cover at zoom 1). */
export function frameSize(iw: number, ih: number, aspect: number, zoom: number): { w: number; h: number } {
  const z = clampZoom(zoom);
  const cover = iw / ih > aspect ? { w: ih * aspect, h: ih } : { w: iw, h: iw / aspect };
  return { w: cover.w / z, h: cover.h / z };
}

/** Zoom into range, then the centre so the frame lies inside the image. */
export function clampCrop(c: Crop, iw: number, ih: number, aspect: number): Crop {
  const zoom = clampZoom(c.zoom);
  const f = frameSize(iw, ih, aspect, zoom);
  const hx = f.w / 2 / iw;
  const hy = f.h / 2 / ih;
  const clampAxis = (v: number, half: number) =>
    half >= 0.5 ? 0.5 : Math.min(1 - half, Math.max(half, Number.isFinite(v) ? v : 0.5));
  return { zoom, cx: clampAxis(c.cx, hx), cy: clampAxis(c.cy, hy) };
}

/** The crop frame in source pixels. */
export function cropRect(c: Crop, iw: number, ih: number, aspect: number): Rect {
  const k = clampCrop(c, iw, ih, aspect);
  const f = frameSize(iw, ih, aspect, k.zoom);
  return { x: k.cx * iw - f.w / 2, y: k.cy * ih - f.h / 2, w: f.w, h: f.h };
}

/**
 * Pan by a fraction of the visible frame (dx, dy in frame widths/heights). Positive dx moves the frame right,
 * i.e. shows more of the image's right side.
 */
export function panBy(c: Crop, dx: number, dy: number, iw: number, ih: number, aspect: number): Crop {
  const f = frameSize(iw, ih, aspect, c.zoom);
  return clampCrop({ ...c, cx: c.cx + (dx * f.w) / iw, cy: c.cy + (dy * f.h) / ih }, iw, ih, aspect);
}

/** Drag: the image follows the pointer. `dxPx`, `dyPx` are screen pixels; `framePx` is the frame's screen width. */
export function dragBy(
  c: Crop,
  dxPx: number,
  dyPx: number,
  framePx: number,
  iw: number,
  ih: number,
  aspect: number,
): Crop {
  if (framePx <= 0) return c;
  const f = frameSize(iw, ih, aspect, c.zoom);
  const srcPerPx = f.w / framePx;
  return clampCrop(
    { ...c, cx: c.cx - (dxPx * srcPerPx) / iw, cy: c.cy - (dyPx * srcPerPx) / ih },
    iw,
    ih,
    aspect,
  );
}

/**
 * Zoom to `zoom`, keeping the source point under (`px`, `py`) fixed, where px/py are 0–1 within the frame
 * (0.5, 0.5 = zoom about the centre).
 */
export function zoomAt(
  c: Crop,
  zoom: number,
  px: number,
  py: number,
  iw: number,
  ih: number,
  aspect: number,
): Crop {
  const before = cropRect(c, iw, ih, aspect);
  const z = clampZoom(zoom);
  const f = frameSize(iw, ih, aspect, z);
  // The source point under the pointer.
  const sx = before.x + px * before.w;
  const sy = before.y + py * before.h;
  const x = sx - px * f.w;
  const y = sy - py * f.h;
  return clampCrop({ zoom: z, cx: (x + f.w / 2) / iw, cy: (y + f.h / 2) / ih }, iw, ih, aspect);
}

export const ZOOM_STEP = 1.1;
export const PAN_STEP = 0.02;
export const PAN_STEP_FAST = 0.1;

/** Keyboard: arrows pan (Shift faster), + / − zoom, 0 resets. Returns null for keys it does not handle. */
export function cropKey(
  c: Crop,
  key: string,
  shift: boolean,
  iw: number,
  ih: number,
  aspect: number,
): Crop | null {
  const step = shift ? PAN_STEP_FAST : PAN_STEP;
  switch (key) {
    case 'ArrowLeft':
      return panBy(c, -step, 0, iw, ih, aspect);
    case 'ArrowRight':
      return panBy(c, step, 0, iw, ih, aspect);
    case 'ArrowUp':
      return panBy(c, 0, -step, iw, ih, aspect);
    case 'ArrowDown':
      return panBy(c, 0, step, iw, ih, aspect);
    case '+':
    case '=':
      return zoomAt(c, c.zoom * ZOOM_STEP, 0.5, 0.5, iw, ih, aspect);
    case '-':
    case '_':
      return zoomAt(c, c.zoom / ZOOM_STEP, 0.5, 0.5, iw, ih, aspect);
    case '0':
      return { ...DEFAULT_CROP };
    default:
      return null;
  }
}

export function sameCrop(a: Crop | undefined, b: Crop | undefined): boolean {
  const x = a ?? DEFAULT_CROP;
  const y = b ?? DEFAULT_CROP;
  const eq = (p: number, q: number) => Math.abs(p - q) < 1e-9;
  return eq(x.zoom, y.zoom) && eq(x.cx, y.cx) && eq(x.cy, y.cy);
}
