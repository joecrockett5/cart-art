// The ingest Worker: a thin wrapper over `IngestEngine`, so listing, header reads, SD import and CRCs never run on
// the main thread (docs/ARCHITECTURE.md §4). Files are read here and nothing leaves the browser.

import { openCartArtDb } from '../store/schema';
import type { CartArtDb } from '../store/schema';
import { errorMessage, IngestEngine } from './engine';
import type { FromWorker, ToWorker } from './protocol';
import { dirFromFiles, dirFromHandle, dirFromListing, isListing } from './source';

let dbp: Promise<CartArtDb> | undefined;
const engine = new IngestEngine(() => (dbp ??= openCartArtDb()));

const post = (m: FromWorker) => self.postMessage(m);
const fail = (reqId: number, e: unknown) =>
  post({ type: 'result', reqId, ok: false, error: errorMessage(e) });

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.type === 'open') {
    const { reqId, source, remember } = m;
    const root = Array.isArray(source)
      ? dirFromFiles(source)
      : isListing(source)
        ? dirFromListing(source)
        : dirFromHandle(source);
    const handle = Array.isArray(source) || isListing(source) || !remember ? undefined : source;
    engine
      .open(root, (event) => post({ type: 'event', reqId, event }), handle)
      .then((value) => post({ type: 'result', reqId, ok: true, value }))
      .catch((e: unknown) => fail(reqId, e));
  } else {
    engine
      .crcOf(m.library, m.cartId)
      .then((value) => post({ type: 'result', reqId: m.reqId, ok: true, value }))
      .catch((e: unknown) => fail(m.reqId, e));
  }
};
