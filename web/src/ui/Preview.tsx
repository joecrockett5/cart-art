// The large live preview of the real PNG at the chosen size (1000×1000 by default) on a checkerboard
// (brief §5.3), re-rendered after a short debounce whenever the cart or the settings change.

import { useEffect, useRef, useState } from 'preact/hooks';
import { backgroundColour, outputSize, type CartView, type Settings } from '../types';
import { useUi } from './context';
import { lookKey, specOf } from './labels';

export const PREVIEW_DEBOUNCE_MS = 180;

export function Preview({ view, settings }: { view: CartView; settings: Settings }) {
  const { services } = useUi();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const key = `${lookKey(view)}|${JSON.stringify(settings)}`;
  const size = outputSize(settings.sizePx);
  const bg = backgroundColour(settings.background);

  useEffect(() => {
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const png = await services.render.png(await specOf(services.store, view), settings);
        if (!live) return;
        const next = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next;
        setUrl(next);
        setError(null);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (live) setBusy(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  return (
    <figure class="preview" aria-busy={busy}>
      <div class="checker">
        {url && (
          <img
            src={url}
            width={size}
            height={size}
            alt={`Preview of ${view.rom.stem} as a ${size} × ${size} PNG`}
          />
        )}
        {busy && (
          // Not a live region: it would be read after every edit. The figure's aria-busy says the same.
          <span class="preview-busy">Rendering…</span>
        )}
      </div>
      <figcaption>
        {error ? (
          <span role="alert">
            Couldn't render the preview: {error.replace(/\.$/, '')}. Change anything to try again, or reload
            the page if it keeps failing.
          </span>
        ) : (
          `${size} × ${size} PNG, ${bg ? `${bg} background` : 'transparent background'}`
        )}
      </figcaption>
    </figure>
  );
}
