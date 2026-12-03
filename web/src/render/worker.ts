// A render Worker: instantiates the WASM renderer once and answers one request at a time (protocol.ts). The client
// sends a `WasmInit` first: with the page's compiled module, or without one, and then this Worker compiles it and
// sends the module back for the others (wasm.ts). Requests that arrive before the renderer is ready wait for it.

/// <reference lib="webworker" />

import type { RenderEngine } from './api';
import { loadEngine } from './engine';
import { isWasmInit, transferables, type Req, type Res, type WasmInit } from './protocol';
import { compileRenderer, postWasm } from './wasm';

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function start(init: WasmInit): Promise<RenderEngine> {
  if (init.module) return loadEngine(init.module);
  let module: WebAssembly.Module | undefined;
  try {
    module = await compileRenderer();
  } catch (e) {
    console.warn('compiling the renderer failed; loading it the plain way', e);
  }
  postWasm(scope, module);
  return loadEngine(module);
}

let initialised: (m: WasmInit) => void;
const engine = new Promise<WasmInit>((resolve) => (initialised = resolve)).then(start);

scope.onmessage = async (e: MessageEvent<Req | WasmInit>) => {
  if (isWasmInit(e.data)) {
    initialised(e.data);
    return;
  }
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
