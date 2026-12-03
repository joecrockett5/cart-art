// Thumbnail scheduling for the grid (ARCHITECTURE §10, §11): only mounted (visible) cards ask; the newest request
// runs first so the cards in view after a fast scroll come before ones already scrolled past; requests from cards
// that unmount before they start are dropped; results are kept in a small LRU of ImageBitmaps.

import type { RenderApi } from '../render/api';
import type { StoreApi } from '../services';
import type { CartView } from '../types';
import { lookKey, specOf } from './labels';

export type Thumb = ImageBitmap | ImageData;

/** Called once: with the thumbnail, or with `null` if it couldn't be drawn (the card then stops loading). */
type Listener = (t: Thumb | null) => void;

interface Job {
  key: string;
  view: CartView;
  listeners: Set<Listener>;
}

export class ThumbnailCache {
  private cache = new Map<string, Thumb>();
  private queue: Job[] = [];
  private jobs = new Map<string, Job>();
  private inFlight = 0;

  constructor(
    private render: RenderApi,
    private store: StoreApi,
    private maxInFlight = 4,
    private maxEntries = 300,
  ) {}

  get(view: CartView): Thumb | undefined {
    const key = lookKey(view);
    const t = this.cache.get(key);
    if (t) {
      this.cache.delete(key);
      this.cache.set(key, t);
    }
    return t;
  }

  /** Ask for a thumbnail; returns a cancel function. Calls `listener` once, when it is ready or has failed. */
  request(view: CartView, listener: Listener): () => void {
    const key = lookKey(view);
    const hit = this.get(view);
    if (hit) {
      listener(hit);
      return () => {};
    }
    let job = this.jobs.get(key);
    if (!job) {
      job = { key, view, listeners: new Set() };
      this.jobs.set(key, job);
      this.queue.push(job);
    } else {
      // Asked again: move to the front.
      const i = this.queue.indexOf(job);
      if (i >= 0) {
        this.queue.splice(i, 1);
        this.queue.push(job);
      }
    }
    job.listeners.add(listener);
    this.pump();
    const j = job;
    return () => {
      j.listeners.delete(listener);
      if (j.listeners.size === 0) {
        const i = this.queue.indexOf(j);
        if (i >= 0) {
          this.queue.splice(i, 1);
          this.jobs.delete(j.key);
        }
      }
    };
  }

  private pump(): void {
    while (this.inFlight < this.maxInFlight && this.queue.length > 0) {
      const job = this.queue.pop()!;
      this.inFlight++;
      void this.run(job).finally(() => {
        this.inFlight--;
        this.pump();
      });
    }
  }

  private async run(job: Job): Promise<void> {
    try {
      const rgba = await this.render.thumbnail(await specOf(this.store, job.view));
      const data = new ImageData(rgba.data as Uint8ClampedArray<ArrayBuffer>, rgba.width, rgba.height);
      const thumb: Thumb = typeof createImageBitmap === 'function' ? await createImageBitmap(data) : data;
      this.cache.set(job.key, thumb);
      while (this.cache.size > this.maxEntries) {
        const oldest = this.cache.keys().next().value as string;
        const t = this.cache.get(oldest);
        this.cache.delete(oldest);
        if (t && 'close' in t) t.close();
      }
      for (const l of job.listeners) l(thumb);
    } catch (e) {
      // Not cached: a card that mounts again asks again.
      console.warn('thumbnail failed', job.view.rom.id, e);
      for (const l of job.listeners) l(null);
    } finally {
      this.jobs.delete(job.key);
    }
  }
}

export function drawThumb(canvas: HTMLCanvasElement, t: Thumb): void {
  if (canvas.width !== t.width) canvas.width = t.width;
  if (canvas.height !== t.height) canvas.height = t.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, t.width, t.height);
  if (t instanceof ImageData) ctx.putImageData(t, 0, 0);
  else ctx.drawImage(t, 0, 0);
}
