// The WASM renderer compiled once per page (docs/ARCHITECTURE.md §11). The module is ~9 MB, and each render Worker
// and the export Worker used to fetch and compile their own copy. Now the first render Worker compiles it
// (`compileStreaming` compiles while it downloads, and the work that ends a compile stays off the page's main
// thread) and sends the `WebAssembly.Module` back; the client posts it to every other Worker, which only
// instantiates it. Where that is not possible (no streaming compile or the wrong MIME type, a failed fetch, a
// browser that won't clone a Module) a Worker gets no module and loads its own, as before.

import wasmUrl from './pkg/cart_render_wasm_bg.wasm?url';
import type { WasmInit } from './protocol';

/** Fetch and compile the renderer (in a Worker). */
export async function compileRenderer(): Promise<WebAssembly.Module> {
  // The site's own bundled asset (the URL the wasm-bindgen glue would fetch itself), never another origin.
  // eslint-disable-next-line no-restricted-globals
  const load = () => fetch(wasmUrl);
  if (typeof WebAssembly.compileStreaming === 'function') {
    try {
      return await WebAssembly.compileStreaming(load());
    } catch {
      // Usually a server that doesn't send `application/wasm`: compile from the bytes instead.
    }
  }
  const res = await load();
  if (!res.ok) throw new Error(`fetching the renderer: ${res.status}`);
  return WebAssembly.compile(await res.arrayBuffer());
}

/** Send `module` to a Worker; if the browser can't clone it, send none and the Worker loads its own. */
export function postWasm(
  target: { postMessage(m: WasmInit): void },
  module: WebAssembly.Module | undefined,
): void {
  if (module) {
    try {
      target.postMessage({ type: 'wasm', module });
      return;
    } catch {
      // DataCloneError: fall through.
    }
  }
  target.postMessage({ type: 'wasm' });
}

let shared: Promise<WebAssembly.Module | undefined> | undefined;

/** The render client publishes the module its first Worker compiles, for the page's other Workers. */
export function shareModule(module: Promise<WebAssembly.Module | undefined>): void {
  shared = module;
}

/** The page's compiled renderer, or `undefined` if there is none (yet): the Worker then loads its own. */
export function sharedModule(): Promise<WebAssembly.Module | undefined> {
  return shared ?? Promise.resolve(undefined);
}
