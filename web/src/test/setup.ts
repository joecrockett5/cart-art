// Vitest setup: an in-memory IndexedDB for store and ingest tests.
//
// fake-indexeddb clones values with the global `structuredClone`, which in Vitest's jsdom environment is Node's.
// Node's clone returns Node-realm typed arrays (so `instanceof Uint8Array` fails against jsdom's globals) and turns
// jsdom `Blob`s into empty plain objects. Browsers store both natively, so the tests use a clone that keeps the
// test realm: typed arrays are copied with this realm's constructors and Blobs (immutable) are kept by reference.
import 'fake-indexeddb/auto';

function realmClone(value: unknown, seen: Map<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new DOMException('value could not be cloned', 'DataCloneError');
    }
    return value;
  }
  const hit = seen.get(value);
  if (hit !== undefined) return hit;
  if (value instanceof Blob) return value;
  if (ArrayBuffer.isView(value)) {
    const name = Object.prototype.toString.call(value).slice(8, -1);
    const Ctor = (globalThis as unknown as Record<string, new (b: ArrayBuffer) => ArrayBufferView>)[name];
    if (!Ctor || value instanceof DataView) throw new DOMException(`cannot clone ${name}`, 'DataCloneError');
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Ctor(copy.buffer);
  }
  const tag = Object.prototype.toString.call(value);
  if (tag === '[object ArrayBuffer]') return (value as ArrayBuffer).slice(0);
  if (tag === '[object Date]') return new Date((value as Date).getTime());
  if (tag === '[object Map]') {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value as Map<unknown, unknown>) out.set(realmClone(k, seen), realmClone(v, seen));
    return out;
  }
  if (tag === '[object Set]') {
    const out = new Set();
    seen.set(value, out);
    for (const v of value as Set<unknown>) out.add(realmClone(v, seen));
    return out;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const v of value) out.push(realmClone(v, seen));
    return out;
  }
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value)) out[k] = realmClone(v, seen);
  return out;
}

globalThis.structuredClone = ((value: unknown) => realmClone(value, new Map())) as typeof structuredClone;
