// The export Worker (docs/ARCHITECTURE.md §8): renders with the WASM engine and streams zips. All logic is in
// `run.ts`; this file only connects it to the Worker scope. The engine (`web/src/render/engine.ts`, track A) is
// loaded lazily, and only for the images zip.

import type { RenderEngine } from '../render/api';
import type { WorkerScopeLike } from './protocol';
import { serve } from './run';

// `import.meta.glob` resolves to nothing when the engine module is absent, so this builds before track A lands.
const engines = import.meta.glob<{ loadEngine: () => Promise<RenderEngine> }>('../render/engine.ts');

async function loadEngine(): Promise<RenderEngine> {
  const load = engines['../render/engine.ts'];
  if (!load) throw new Error('The renderer is not built into this site.');
  return (await load()).loadEngine();
}

serve(self as unknown as WorkerScopeLike, loadEngine);
