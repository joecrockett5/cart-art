// Cloudflare Worker entry point: all behaviour lives in `handle.ts`.

import { handle, type CacheLike, type Env } from './handle';

interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    const cache = (globalThis as unknown as { caches?: { default?: CacheLike } }).caches?.default;
    return handle(req, env, {
      fetch: (r) => fetch(r),
      cache,
      waitUntil: (p) => ctx.waitUntil(p),
    });
  },
};
