// A render Worker: loads the WASM renderer once and answers one request at a time (protocol.ts).

/// <reference lib="webworker" />

import { loadEngine } from './engine';
import { transferables, type Req, type Res } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const engine = loadEngine();

scope.onmessage = async (e: MessageEvent<Req>) => {
  const { id, op, args } = e.data;
  let res: Res;
  try {
    const run = (await engine)[op] as (...a: unknown[]) => unknown;
    const result = run(...args);
    res = { id, ok: true, result };
    scope.postMessage(res, transferables(result));
  } catch (err) {
    res = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    scope.postMessage(res);
  }
};
