// Shared UI plumbing: the services object, the thumbnail cache and header facts, given to components by context.

import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { HeaderFacts } from '../render/api';
import type { Services } from '../services';
import type { CartView } from '../types';
import type { ThumbnailCache } from './thumbnails';

/** Header facts per cart id (the default shell and auto shape come from the renderer, the single source). */
export class FactsCache {
  private done = new Map<string, HeaderFacts>();
  private pending = new Map<string, Promise<HeaderFacts>>();
  constructor(private services: Services) {}

  get(view: CartView): HeaderFacts | undefined {
    return this.done.get(view.rom.id);
  }

  load(view: CartView): Promise<HeaderFacts> {
    const id = view.rom.id;
    const hit = this.done.get(id);
    if (hit) return Promise.resolve(hit);
    let p = this.pending.get(id);
    if (!p) {
      p = this.services.render.headerFacts(view.rom.system, view.rom.header).then(
        (f) => {
          this.done.set(id, f);
          this.pending.delete(id);
          return f;
        },
        (e: unknown) => {
          // Don't keep a failure: a renderer that comes back (it reloads its engine on the next job) gets asked again.
          this.pending.delete(id);
          throw e;
        },
      );
      this.pending.set(id, p);
    }
    return p;
  }
}

export interface UiContext {
  services: Services;
  thumbs: ThumbnailCache;
  facts: FactsCache;
}

export const Ctx = createContext<UiContext | null>(null);

export function useUi(): UiContext {
  const c = useContext(Ctx);
  if (!c) throw new Error('UI context missing');
  return c;
}

export function useFacts(view: CartView | undefined): HeaderFacts | undefined {
  const { facts } = useUi();
  const [, force] = useState(0);
  const f = view ? facts.get(view) : undefined;
  useEffect(() => {
    if (!view || f) return;
    let live = true;
    void facts.load(view).then(() => live && force((n) => n + 1));
    return () => {
      live = false;
    };
  }, [view?.rom.id, f]);
  return f;
}

/** Calls `fn` with the latest value at most once per `ms` (trailing), e.g. for colour-picker drags. */
export function throttle<T>(fn: (v: T) => void, ms: number): { (v: T): void; flush(): void } {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { v: T } | undefined;
  const run = () => {
    timer = undefined;
    last = Date.now();
    if (pending) {
      const p = pending;
      pending = undefined;
      fn(p.v);
    }
  };
  const t = (v: T) => {
    pending = { v };
    const wait = ms - (Date.now() - last);
    if (wait <= 0 && !timer) run();
    else if (!timer) timer = setTimeout(run, Math.max(0, wait));
  };
  t.flush = () => {
    if (timer) clearTimeout(timer);
    run();
  };
  return t;
}
