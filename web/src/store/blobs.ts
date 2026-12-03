// Content-addressed blobs (docs/ARCHITECTURE.md §7): key = SHA-256 hex of the bytes, so equal images are stored once.

import type { BlobRef } from '../types';
import type { CartArtDb } from './schema';

export async function sha256Hex(bytes: Uint8Array): Promise<BlobRef> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  let hex = '';
  for (const b of digest) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** Store `bytes` unless a blob with the same hash exists; returns the hash. */
export async function putBlobBytes(db: CartArtDb, bytes: Uint8Array, type: string): Promise<BlobRef> {
  const hash = await sha256Hex(bytes);
  const tx = db.transaction('blobs', 'readwrite');
  if ((await tx.store.getKey(hash)) === undefined) {
    await tx.store.put({ hash, bytes: new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), type });
  }
  await tx.done;
  return hash;
}

export async function getBlobBytes(db: CartArtDb, ref: BlobRef): Promise<Uint8Array> {
  const rec = await db.get('blobs', ref);
  if (!rec) throw new Error(`No blob ${ref}`);
  return new Uint8Array(await rec.bytes.arrayBuffer());
}
