// One-line explanations of the online-label state (DECISIONS D10).

import type { ArtStatus } from '../services';

export const ART_OFF = 'Online labels are off: set an art host in Settings.';

export function artLine(s: ArtStatus): string {
  switch (s.state) {
    case 'off':
      return ART_OFF;
    case 'untested':
      return `Online labels from ${hostName(s.host)}: not checked yet.`;
    case 'ready':
      return `Online labels from ${hostName(s.host)}: ${s.carts.toLocaleString('en')} games in the index.`;
    case 'unavailable':
      // The art client's messages are whole sentences ("Online labels are unavailable: …").
      return s.message;
  }
}

export function hostName(host: string): string {
  try {
    return new URL(host).host;
  } catch {
    return host;
  }
}

/** Empty, or an http(s) URL normalised with a trailing `/`. Returns null when invalid. */
export function normaliseHost(input: string): string | null {
  const t = input.trim();
  if (t === '') return '';
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  u.search = '';
  u.hash = '';
  const s = u.toString();
  return s.endsWith('/') ? s : `${s}/`;
}
