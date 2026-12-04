// Whether this window looks private (Chrome's Incognito, an off-the-record profile). Chromium crashes the whole
// browser when an off-the-record profile reads a directory handle back from IndexedDB (DECISIONS D16), so a private
// window doesn't store one and doesn't offer "Reopen".
//
// Browsers hide private mode on purpose, so this is a heuristic. Chromium gives an off-the-record profile a storage
// quota tied to memory (3 GiB on a 16 GB machine), while a normal profile reports a fixed 10 GiB. The test is the
// one used by the detectIncognito library: a quota below twice the JS heap limit. A miss either way is safe:
// a normal window taken for private only loses "Reopen", and a private one taken for normal stores the handle,
// which only "Reopen" reads (opening a folder never does).

interface Env {
  estimate?: () => Promise<StorageEstimate>;
  heapLimit?: number;
}

function env(): Env {
  const nav = globalThis.navigator as Navigator | undefined;
  const memory = (globalThis.performance as { memory?: { jsHeapSizeLimit?: number } } | undefined)?.memory;
  return {
    estimate: nav?.storage?.estimate ? () => nav.storage.estimate() : undefined,
    heapLimit: memory?.jsHeapSizeLimit,
  };
}

/** The heap limit to compare with where the browser doesn't give one (detectIncognito's fallback). */
const DEFAULT_HEAP_LIMIT = 1024 * 1024 * 1024;

export async function looksPrivate(e: Env = env()): Promise<boolean> {
  if (!e.estimate) return false;
  try {
    const { quota } = await e.estimate();
    if (typeof quota !== 'number' || !Number.isFinite(quota) || quota <= 0) return false;
    return quota < 2 * (e.heapLimit ?? DEFAULT_HEAP_LIMIT);
  } catch {
    return false;
  }
}
