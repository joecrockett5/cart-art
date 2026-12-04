// The renderer, synchronous, over the WASM build of crates/cart-render-wasm (web/src/render/pkg, made by
// `npm run wasm`). Bytes cross as Uint8Arrays; structured arguments and results cross as JSON strings.

import init, * as wasm from './pkg/cart_render_wasm.js';
import { backgroundColour, outputSize, type Crop, type Settings, type System } from '../types';
import type { ArtKind, CartSpec, HeaderFacts, LabelProbe, RenderEngine, Rgba } from './api';

/** The `cart_render::API_VERSION` this file was written for. */
export const API_VERSION = 1;

const NO_BYTES = new Uint8Array(0);

/** The spec as the WASM side takes it: JSON without the bytes, then the header and the label art. */
function specArgs(spec: CartSpec): [string, Uint8Array, Uint8Array] {
  const art = typeof spec.label === 'string' ? NO_BYTES : spec.label;
  const label = typeof spec.label === 'string' ? spec.label : 'art';
  const json = JSON.stringify({ system: spec.system, stem: spec.stem, shell: spec.shell, label });
  return [json, spec.header, art];
}

function rgba(p: wasm.Pixels): Rgba {
  try {
    const bytes = p.takeData();
    return {
      width: p.width,
      height: p.height,
      data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length),
    };
  } finally {
    p.free();
  }
}

function settingsJson(s: Settings): string {
  const { fillPercent, paddingPx, shadow, shadowStrength } = s;
  return JSON.stringify({
    sizePx: outputSize(s.sizePx),
    fillPercent,
    paddingPx,
    shadow,
    shadowStrength,
    background: backgroundColour(s.background) ?? '',
  });
}

/** The engine over an already initialised WASM module (`init` or `initSync` from ./pkg). */
export function createEngine(): RenderEngine {
  const version = wasm.apiVersion();
  if (version !== API_VERSION) {
    throw new Error(
      `the renderer is API ${version}, this app expects ${API_VERSION}: rebuild with npm run wasm`,
    );
  }
  return {
    thumbnail: (spec: CartSpec) => rgba(wasm.thumbnail(...specArgs(spec))),
    png: (spec: CartSpec, settings: Settings) => wasm.png(...specArgs(spec), settingsJson(settings)),
    bakeLabel: (source: Uint8Array, system: System, crop: Crop) =>
      wasm.bakeLabel(source, system, JSON.stringify(crop)),
    labelFromArt: (image: Uint8Array, system: System, art: ArtKind) =>
      wasm.labelFromArt(image, system, JSON.stringify(art)),
    probeLabel: (png: Uint8Array) => JSON.parse(wasm.probeLabel(png)) as LabelProbe,
    headerFacts: (system: System, header: Uint8Array) =>
      JSON.parse(wasm.headerFacts(system, header)) as HeaderFacts,
    decodePreview: (source: Uint8Array, maxSide: number) =>
      rgba(wasm.decodePreview(source, Math.max(1, Math.min(0xffff_ffff, Math.floor(maxSide) || 1)))),
  };
}

let loading: Promise<RenderEngine> | undefined;

/**
 * Instantiate the WASM renderer (once per realm) and return the engine: from `module` when the page compiled it
 * (render/wasm.ts), else by fetching and compiling it here, which is also the fallback if that instantiation fails.
 */
export function loadEngine(module?: WebAssembly.Module): Promise<RenderEngine> {
  loading ??= (module ? init({ module_or_path: module }).catch(() => init()) : init()).then(createEngine);
  loading.catch(() => (loading = undefined));
  return loading;
}
