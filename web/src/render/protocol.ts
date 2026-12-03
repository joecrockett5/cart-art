// Messages between the render client (client.ts) and its Workers (worker.ts): one `WasmInit` each way, then
// requests and their results.

import type { RenderEngine } from './api';

export type Op = keyof RenderEngine;

export interface Req<K extends Op = Op> {
  id: number;
  op: K;
  args: Parameters<RenderEngine[K]>;
}

/**
 * The compiled renderer (wasm.ts). To a Worker that runs it (render/worker.ts, export/worker.ts), its first
 * message: without a module, the Worker compiles its own. From a render Worker that compiled it: the module for the
 * others, or none if it couldn't.
 */
export interface WasmInit {
  type: 'wasm';
  module?: WebAssembly.Module;
}

export function isWasmInit(m: unknown): m is WasmInit {
  return typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'wasm';
}

export type Res = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** The buffers in a result that can be moved rather than copied back to the page. */
export function transferables(result: unknown): Transferable[] {
  const buffer = (v: unknown) =>
    ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer && v.byteLength === v.buffer.byteLength
      ? [v.buffer]
      : [];
  if (ArrayBuffer.isView(result)) return buffer(result);
  if (result && typeof result === 'object' && 'data' in result) return buffer(result.data);
  return [];
}
