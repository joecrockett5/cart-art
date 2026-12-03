import { describe, expect, it, vi } from 'vitest';
import type { RenderApi } from '../render/api';
import type { StoreApi } from '../services';
import type { CartView } from '../types';
import { ThumbnailCache } from './thumbnails';

const view = { rom: { id: 'GBA/Broken', system: 'GBA', stem: 'Broken', header: {} } } as unknown as CartView;
const store = {} as StoreApi;

describe('ThumbnailCache', () => {
  it('tells every waiting card when a thumbnail fails, and asks again next time', async () => {
    const thumbnail = vi.fn(() => Promise.reject(new Error('worker died')));
    const cache = new ThumbnailCache({ thumbnail } as unknown as RenderApi, store);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got: unknown[] = [];
    await new Promise<void>((resolve) => {
      let n = 0;
      const done = (t: unknown) => {
        got.push(t);
        if (++n === 2) resolve();
      };
      cache.request(view, (t) => done(t));
      cache.request(view, (t) => done(t));
    });
    expect(got).toEqual([null, null]);
    expect(thumbnail).toHaveBeenCalledTimes(1);
    expect(cache.get(view)).toBeUndefined();

    await new Promise<void>((resolve) => cache.request(view, () => resolve()));
    expect(thumbnail).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
