import { describe, expect, it } from 'vitest';
import { concat, readZip, sameBytes } from './readZip.testing';
import { MAX_ENTRIES, ZipLimitError, ZipWriter } from './zip';

async function build(files: [string, Uint8Array][], limits?: { maxEntries?: number; maxOffset?: number }) {
  const chunks: Uint8Array[] = [];
  const zip = new ZipWriter((c) => void chunks.push(c.slice()), limits);
  for (const [name, data] of files) await zip.add(name, data);
  await zip.finish();
  return { bytes: concat(chunks), chunks, zip };
}

const enc = (s: string) => new TextEncoder().encode(s);

describe('ZipWriter', () => {
  it('writes stored entries with UTF-8 names, a fixed date and data descriptors', async () => {
    const files: [string, Uint8Array][] = [
      ['GBA/Pokemon - Emerald Version (USA, Europe).png', enc('emerald')],
      ['GB/Pokémon - Edición Roja [S].png', enc('roja')],
      ['GBC/ポケットモンスター 金.png', enc('kin')],
      ['GBA/Ver. 1.1 (Rev 2)...png', new Uint8Array(0)],
      ['GB/emoji 🎮.png', new Uint8Array(70_000).map((_, i) => i & 0xff)],
    ];
    const { bytes, zip } = await build(files);
    const read = readZip(bytes);
    expect(read.map((e) => e.name)).toEqual(files.map(([n]) => n));
    for (const [i, e] of read.entries()) {
      expect(sameBytes(e.data, files[i]![1])).toBe(true);
      expect(e.method).toBe(0);
      expect(e.flags).toBe(0x0808);
      expect(e.time).toBe(0);
      expect(e.date).toBe(0x0021); // 1980-01-01
    }
    expect(zip.size).toBe(bytes.length);
    expect(zip.entries).toBe(files.length);
  });

  it('hands one chunk to the sink per entry, then the directory', async () => {
    const { chunks } = await build([
      ['a.png', enc('a')],
      ['b/c.png', enc('bc')],
    ]);
    expect(chunks).toHaveLength(3);
  });

  it('is deterministic', async () => {
    const files: [string, Uint8Array][] = [
      ['GBA/x.png', enc('x')],
      ['GB/y.png', enc('y')],
    ];
    const a = await build(files);
    const b = await build(files);
    expect(sameBytes(a.bytes, b.bytes)).toBe(true);
  });

  it('writes a valid empty archive', async () => {
    const { bytes } = await build([]);
    expect(bytes.length).toBe(22);
    expect(readZip(bytes)).toEqual([]);
  });

  it('keeps names as given: NFC and NFD are different entries', async () => {
    const nfc = 'GB/Pokémon.png';
    const nfd = 'GB/Pokémon.png';
    const { bytes } = await build([
      [nfc, enc('1')],
      [nfd, enc('2')],
    ]);
    expect(readZip(bytes).map((e) => e.name)).toEqual([nfc, nfd]);
  });

  it.each(['', '/abs.png', 'a//b.png', 'a/./b.png', '../x.png', 'a/../b.png', 'a\\b.png', 'a\0.png', 'dir/'])(
    'refuses the name %j',
    async (name) => {
      const zip = new ZipWriter(() => {});
      await expect(zip.add(name, enc('x'))).rejects.toThrow(/bad entry name/);
    },
  );

  it('refuses a duplicate name and an add after finish', async () => {
    const zip = new ZipWriter(() => {});
    await zip.add('a.png', enc('1'));
    expect(zip.has('a.png')).toBe(true);
    expect(zip.has('A.png')).toBe(false);
    await expect(zip.add('a.png', enc('2'))).rejects.toThrow(/duplicate/);
    await zip.finish();
    await expect(zip.add('b.png', enc('2'))).rejects.toThrow(/finished/);
  });

  it('stops before it would need Zip64: entries', async () => {
    expect(MAX_ENTRIES).toBe(0xfffe);
    const zip = new ZipWriter(() => {}, { maxEntries: 2 });
    await zip.add('1', enc('1'));
    await zip.add('2', enc('2'));
    await expect(zip.add('3', enc('3'))).rejects.toBeInstanceOf(ZipLimitError);
    await expect(zip.add('3', enc('3'))).rejects.toThrow('A zip can hold at most 2 files');
  });

  it('stops before it would need Zip64: size, counting the directory still to come', async () => {
    // One entry "a" with 10 bytes: 30 + 1 + 10 + 16 = 57; its directory 46 + 1 + 22 = 69 → 126 in all.
    const ok = new ZipWriter(() => {}, { maxOffset: 126 });
    await ok.add('a', new Uint8Array(10));
    await ok.finish();
    expect(ok.size).toBe(126);
    const over = new ZipWriter(() => {}, { maxOffset: 125 });
    await expect(over.add('a', new Uint8Array(10))).rejects.toThrow(/larger than 4 GiB/);
    expect(over.size).toBe(0);
  });
});
