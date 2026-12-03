// The export Worker (docs/ARCHITECTURE.md §8): renders with the WASM engine and streams zips. All logic is in
// `run.ts`; this file only connects it to the Worker scope. The engine (`web/src/render/engine.ts`, track A) is
// loaded lazily, and only for the images zip, from the module the page compiled (render/wasm.ts): the client sends
// it first, and this file takes that message before `run.ts` sees any.

import type { RenderEngine } from '../render/api';
import { isWasmInit, type WasmInit } from '../render/protocol';
import type { WorkerScopeLike } from './protocol';
import { serve } from './run';

// `import.meta.glob` resolves to nothing when the engine module is absent, so this builds before track A lands.
const engines = import.meta.glob<{ loadEngine: (module?: WebAssembly.Module) => Promise<RenderEngine> }>(
  '../render/engine.ts',
);

let initialised: (m: WasmInit) => void;
const wasm = new Promise<WasmInit>((resolve) => (initialised = resolve));

async function loadEngine(): Promise<RenderEngine> {
  const load = engines['../render/engine.ts'];
  if (!load) throw new Error('The renderer is not built into this site.');
  const { module } = await wasm;
  return (await load()).loadEngine(module);
}

const scope = self as unknown as WorkerScopeLike;
serve(
  {
    postMessage: (message, transfer) => scope.postMessage(message, transfer),
    set onmessage(handler: WorkerScopeLike['onmessage']) {
      scope.onmessage = (event) => {
        const m: unknown = event.data;
        if (isWasmInit(m)) initialised(m);
        else handler?.(event);
      };
    },
    get onmessage() {
      return scope.onmessage;
    },
  },
  loadEngine,
);
