// The composition root: the real modules (tracks A, B, D) behind the `Services` interfaces. `?fake` (with the dev
// flags `?carts=N` and `?remembered`) swaps in the in-memory fakes the UI was built against.

import { createArt } from '../art/client';
import { createExporter, createWorkerDefault } from '../export/client';
import { createIngest } from '../ingest/client';
import { createRenderClient } from '../render/client';
import type { IngestApi, Services } from '../services';
import { createStore } from '../store/store';
import { createFakeServices } from './dev/fakeServices';

export function createServices(): Services {
  const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  if (params.has('fake')) {
    const carts = Number(params.get('carts'));
    return createFakeServices({
      carts: Number.isFinite(carts) && carts > 0 ? Math.min(carts, 5000) : undefined,
      remembered: params.has('remembered'),
    });
  }
  return createRealServices();
}

export function createRealServices(): Services {
  const render = createRenderClient();
  const store = createStore();
  const opener = createIngest();
  // Opening a library warms the renderer: the WASM compiles and the render Workers start while the ROMs are read,
  // so they are ready when the grid first asks for thumbnails (docs/ARCHITECTURE.md §11).
  const ingest: IngestApi = {
    open: (source, onEvent) => {
      render.warm();
      return opener.open(source, onEvent);
    },
    openDropped: (entries, onEvent) => {
      render.warm();
      return opener.openDropped(entries, onEvent);
    },
    reopen: (library, onEvent) => {
      render.warm();
      return opener.reopen(library, onEvent);
    },
    crcOf: (library, cartId) => opener.crcOf(library, cartId),
    get canPickDirectory() {
      return opener.canPickDirectory;
    },
  };
  const exporter = createExporter({ store, render, createWorker: createWorkerDefault });
  // The host comes from the saved settings; until they are read the client is off (D10), then `setHost` from
  // here and from the Settings dialog keeps it current.
  const art = createArt({ store, render, ingest, artHost: () => '' });
  void store.getSettings().then(
    (s) => art.setHost(s.artHost),
    () => undefined,
  );
  return { render, store, ingest, exporter, art };
}
