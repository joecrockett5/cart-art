// The composition root's one switch: Phase 3 replaces the fakes below with the real modules (tracks A, B, D).

import type { Services } from '../services';
import { createFakeServices } from './dev/fakeServices';

export function createServices(): Services {
  const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  const carts = Number(params.get('carts'));
  return createFakeServices({
    carts: Number.isFinite(carts) && carts > 0 ? Math.min(carts, 5000) : undefined,
    remembered: params.has('remembered'),
  });
}
