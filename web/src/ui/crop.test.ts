import { describe, expect, it } from 'vitest';
import { DEFAULT_CROP } from '../types';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampCrop,
  clampZoom,
  cropKey,
  cropRect,
  dragBy,
  frameAspect,
  frameSize,
  panBy,
  sameCrop,
  zoomAt,
} from './crop';

const GBA = frameAspect('GBA'); // 1280 / 659
const GB = frameAspect('GB'); // 1024 / 914

describe('crop maths', () => {
  it('frame aspects are the baked label sizes', () => {
    expect(GBA).toBeCloseTo(1280 / 659);
    expect(GB).toBeCloseTo(1024 / 914);
    expect(frameAspect('GBC')).toBe(GB);
  });

  it('zoom 1 covers the image: the frame fills one axis exactly', () => {
    // Wide image into a GB frame: full height, cropped width.
    const f = frameSize(2000, 1000, GB, 1);
    expect(f.h).toBeCloseTo(1000);
    expect(f.w).toBeCloseTo(1000 * GB);
    // Tall image into a GBA frame: full width.
    const g = frameSize(800, 1200, GBA, 1);
    expect(g.w).toBeCloseTo(800);
    expect(g.h).toBeCloseTo(800 / GBA);
  });

  it('zoom is clamped to 1–4', () => {
    expect(clampZoom(0.2)).toBe(MIN_ZOOM);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM);
    expect(frameSize(1000, 1000, 1, 10).w).toBeCloseTo(250);
  });

  it('the centre is clamped so the frame stays inside the image', () => {
    const c = clampCrop({ zoom: 2, cx: 0, cy: 1 }, 1000, 1000, 1);
    // Frame is 500×500: centre between 0.25 and 0.75.
    expect(c.cx).toBeCloseTo(0.25);
    expect(c.cy).toBeCloseTo(0.75);
    const r = cropRect({ zoom: 2, cx: -5, cy: 5 }, 1000, 1000, 1);
    expect(r.x).toBeCloseTo(0);
    expect(r.y).toBeCloseTo(500);
    expect(r.x + r.w).toBeLessThanOrEqual(1000 + 1e-9);
  });

  it('at zoom 1 the covered axis cannot pan', () => {
    const c = clampCrop({ zoom: 1, cx: 0.9, cy: 0.9 }, 2000, 1000, GB);
    expect(c.cy).toBeCloseTo(0.5);
    expect(c.cx).toBeGreaterThan(0.5);
    expect(cropRect(c, 2000, 1000, GB).x + cropRect(c, 2000, 1000, GB).w).toBeCloseTo(2000);
  });

  it('panBy moves by a fraction of the frame', () => {
    const c = panBy({ zoom: 2, cx: 0.5, cy: 0.5 }, 0.1, 0, 1000, 1000, 1);
    expect(c.cx).toBeCloseTo(0.5 + (0.1 * 500) / 1000);
  });

  it('dragging right moves the image right, i.e. the frame left', () => {
    const c = dragBy({ zoom: 2, cx: 0.5, cy: 0.5 }, 100, 0, 500, 1000, 1000, 1);
    // 500 source px over a 500 px frame: 1 source px per screen px.
    expect(c.cx).toBeCloseTo(0.4);
    expect(dragBy(c, 10, 10, 0, 1000, 1000, 1)).toBe(c);
  });

  it('zoomAt keeps the point under the pointer fixed', () => {
    const c0 = { zoom: 1, cx: 0.5, cy: 0.5 };
    const before = cropRect(c0, 1000, 1000, 1);
    const sx = before.x + 0.25 * before.w;
    const c1 = zoomAt(c0, 2, 0.25, 0.25, 1000, 1000, 1);
    const after = cropRect(c1, 1000, 1000, 1);
    expect(c1.zoom).toBe(2);
    expect(after.x + 0.25 * after.w).toBeCloseTo(sx);
    expect(zoomAt(c0, 50, 0.5, 0.5, 1000, 1000, 1).zoom).toBe(MAX_ZOOM);
  });

  it('keys: arrows pan (Shift faster), + and − zoom, 0 resets, others ignored', () => {
    const c = { zoom: 2, cx: 0.5, cy: 0.5 };
    const slow = cropKey(c, 'ArrowRight', false, 1000, 1000, 1)!;
    const fast = cropKey(c, 'ArrowRight', true, 1000, 1000, 1)!;
    expect(fast.cx - 0.5).toBeGreaterThan(slow.cx - 0.5);
    expect(cropKey(c, 'ArrowUp', false, 1000, 1000, 1)!.cy).toBeLessThan(0.5);
    expect(cropKey(c, '+', false, 1000, 1000, 1)!.zoom).toBeGreaterThan(2);
    expect(cropKey(c, '=', false, 1000, 1000, 1)!.zoom).toBeGreaterThan(2);
    expect(cropKey(c, '-', false, 1000, 1000, 1)!.zoom).toBeLessThan(2);
    expect(cropKey({ zoom: 1, cx: 0.5, cy: 0.5 }, '-', false, 1000, 1000, 1)!.zoom).toBe(1);
    expect(cropKey(c, '0', false, 1000, 1000, 1)).toEqual(DEFAULT_CROP);
    expect(cropKey(c, 'x', false, 1000, 1000, 1)).toBeNull();
  });

  it('sameCrop treats undefined as the default', () => {
    expect(sameCrop(undefined, DEFAULT_CROP)).toBe(true);
    expect(sameCrop({ zoom: 1.5, cx: 0.5, cy: 0.5 }, undefined)).toBe(false);
  });
});
