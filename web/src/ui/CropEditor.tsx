// Crop with pan and zoom (brief §5.3, 05 §4.2): cover at zoom 1, up to 4×, pan clamped; arrows / Shift+arrows,
// + / −, 0; mouse or touch drag, pinch and wheel zoom. The frame has the well's aspect; outside is dimmed.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Rgba } from '../render/api';
import type { Crop, System } from '../types';
import { DEFAULT_CROP } from '../types';
import { useUi } from './context';
import { MAX_ZOOM, MIN_ZOOM, clampCrop, cropKey, cropRect, dragBy, frameAspect, zoomAt } from './crop';

export interface CropEditorProps {
  source: Uint8Array;
  system: System;
  initial?: Crop;
  title: string;
  onApply: (crop: Crop) => void;
  onCancel: () => void;
  busy?: boolean;
}

const MARGIN = 28;

export function CropEditor(p: CropEditorProps) {
  const { services } = useUi();
  const aspect = frameAspect(p.system);
  const [img, setImg] = useState<{ bmp: CanvasImageSource; w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState<Crop>(p.initial ?? DEFAULT_CROP);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);

  useEffect(() => {
    let live = true;
    services.render
      .decodePreview(p.source, 1600)
      .then(async (rgba: Rgba) => {
        const data = new ImageData(rgba.data as Uint8ClampedArray<ArrayBuffer>, rgba.width, rgba.height);
        let bmp: CanvasImageSource;
        if (typeof createImageBitmap === 'function') bmp = await createImageBitmap(data);
        else {
          const c = document.createElement('canvas');
          c.width = rgba.width;
          c.height = rgba.height;
          c.getContext('2d')?.putImageData(data, 0, 0);
          bmp = c;
        }
        if (!live) return;
        setImg({ bmp, w: rgba.width, h: rgba.height });
        setCrop((c) => clampCrop(c, rgba.width, rgba.height, aspect));
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [p.source]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const m = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    m();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const frameW = Math.max(80, width - 2 * MARGIN);
  const frameH = frameW / aspect;
  const cssW = frameW + 2 * MARGIN;
  const cssH = frameH + 2 * MARGIN;

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(cssH * dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const r = cropRect(crop, img.w, img.h, aspect);
    const s = frameW / r.w;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img.bmp, MARGIN - r.x * s, MARGIN - r.y * s, img.w * s, img.h * s);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.rect(0, 0, cssW, cssH);
    ctx.rect(MARGIN, MARGIN, frameW, frameH);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.strokeRect(MARGIN - 1, MARGIN - 1, frameW + 2, frameH + 2);
  }, [img, crop, cssW, cssH]);

  // Wheel zoom needs a non-passive listener.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const px = (e.clientX - rect.left - MARGIN) / frameW;
      const py = (e.clientY - rect.top - MARGIN) / frameH;
      setCrop((cur) => zoomAt(cur, cur.zoom * Math.exp(-e.deltaY * 0.0015), px, py, img.w, img.h, aspect));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, [img, frameW, frameH]);

  const onPointerDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: crop.zoom };
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !img) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const z = (pinch.current.zoom * d) / Math.max(1, pinch.current.dist);
      setCrop((cur) => zoomAt(cur, z, 0.5, 0.5, img.w, img.h, aspect));
      return;
    }
    setCrop((cur) => dragBy(cur, e.clientX - prev.x, e.clientY - prev.y, frameW, img.w, img.h, aspect));
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!img || e.ctrlKey || e.metaKey || e.altKey) return;
    const next = cropKey(crop, e.key, e.shiftKey, img.w, img.h, aspect);
    if (next) {
      e.preventDefault();
      setCrop(next);
    }
  };

  const pct = Math.round(crop.zoom * 100);
  return (
    <section class="crop" aria-label={p.title}>
      <h3>{p.title}</h3>
      {error ? (
        <p role="alert" class="field-error">
          This image can't be read: {error}
        </p>
      ) : (
        <div ref={box} class="crop-box">
          <canvas
            ref={canvas}
            class="crop-canvas"
            style={{ width: `${cssW}px`, height: `${cssH}px` }}
            tabIndex={0}
            role="img"
            aria-roledescription="crop area"
            aria-label={`Crop frame at ${pct}% zoom. Drag or use the arrow keys to move (Shift moves faster), + and − to zoom, 0 to reset.`}
            data-autofocus
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
          />
          {!img && <p role="status">Loading the image…</p>}
        </div>
      )}
      <div class="crop-controls">
        <label class="zoom">
          Zoom
          <input
            type="range"
            min={MIN_ZOOM * 100}
            max={MAX_ZOOM * 100}
            step={1}
            value={pct}
            disabled={!img}
            aria-label="Zoom"
            aria-valuetext={`${pct}%`}
            onInput={(e) => {
              if (!img) return;
              const z = Number((e.currentTarget as HTMLInputElement).value) / 100;
              setCrop((cur) => zoomAt(cur, z, 0.5, 0.5, img.w, img.h, aspect));
            }}
          />
          {/* The slider's value text says the same; an <output> is a live region and would repeat it. */}
          <output aria-hidden="true">{pct}%</output>
        </label>
        <button type="button" onClick={() => setCrop({ ...DEFAULT_CROP })} disabled={!img}>
          Reset crop
        </button>
      </div>
      <p class="hint">
        Drag to move, scroll or pinch to zoom. Keys: arrows move (Shift for bigger steps), + and − zoom, 0
        resets. The frame is the label's shape on the cart.
      </p>
      <div class="dialog-actions">
        <button type="button" onClick={p.onCancel} disabled={p.busy}>
          Cancel
        </button>
        <button type="button" class="primary" onClick={() => p.onApply(crop)} disabled={!img || p.busy}>
          {p.busy ? 'Applying…' : 'Apply crop'}
        </button>
      </div>
    </section>
  );
}
