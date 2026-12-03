import { describe, expect, it, vi } from 'vitest';
import type { ImportedLabelRecord } from '../store/schema';
import { DEFAULT_SETTINGS, type LabelState, type ShellEdit } from '../types';
import { IMAGES_ZIP_NAME, LABELS_ZIP_NAME, createExporter, type ExporterDeps } from './client';
import { bytesOf, rom, view } from './fixtures.testing';
import { FakeWorker, describeSpec, fakeEngine, fakeStore, recordingSave } from './harness.testing';
import { readZip, sameBytes } from './readZip.testing';
import type { CartView } from '../types';

const art = (ref: string, origin: 'sd-import' | 'upload' | 'online' = 'upload'): LabelState => ({
  kind: 'art',
  origin,
  original: ref,
  art: ref,
});
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function setup(
  views: CartView[],
  blobs: Record<string, Uint8Array> = {},
  opts: {
    fail?: (stem: string) => boolean;
    edits?: Map<string, ShellEdit>;
    imported?: ImportedLabelRecord[];
    library?: Parameters<typeof fakeStore>[2];
  } = {},
) {
  const engine = fakeEngine((s) => opts.fail?.(s.stem) ?? false);
  const workers: FakeWorker[] = [];
  const { save, opened } = recordingSave();
  const render = {
    png: vi.fn(async (spec: Parameters<typeof engine.png>[0]) => engine.png(spec, DEFAULT_SETTINGS)),
  };
  const deps: ExporterDeps = {
    store: fakeStore(views, blobs, opts.library),
    render,
    createWorker: () => {
      const w = new FakeWorker(async () => engine);
      workers.push(w);
      return w;
    },
    save,
    shellEdits: async () => opts.edits ?? new Map(),
    importedLabels: async () => opts.imported ?? [],
  };
  return { exporter: createExporter(deps), engine, workers, opened, render };
}

describe('downloadImages', () => {
  const views = [
    view(rom('GB', 'Tetris (World) (Rev 1)'), { kind: 'text' }),
    view(rom('GBA', 'Pokemon - Emerald Version (USA, Europe)'), art('emerald')),
    view(rom('GBC', 'Same Name')),
    view(rom('GB', 'Same Name'), { kind: 'none' }),
    view(rom('GBA', 'ポケットモンスター ルビー')),
    view(rom('GB', 'Dr. Mario [!]'), undefined, { outline: 'rounded', colour: 'cc0000', finish: 'solid' }),
    view(rom('GBA', 'v1.1...final.')),
    view(rom('GBC', 'Pokémon Gold (NFD)')),
  ];

  it('zips GBA/, GB/ and GBC/ PNGs named by the ROM stem, in platform-then-stem order', async () => {
    const { exporter, opened, workers } = setup(views, { emerald: bytesOf('EMERALD-LABEL') });
    const progress: number[] = [];
    const report = await exporter.downloadImages(views, DEFAULT_SETTINGS, (p) => progress.push(p.done));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ name: IMAGES_ZIP_NAME, type: 'application/zip', state: 'closed' });
    const entries = readZip(opened[0]!.bytes());
    expect(entries.map((e) => e.name)).toEqual([
      'GBA/Pokemon - Emerald Version (USA, Europe).png',
      'GBA/v1.1...final..png',
      'GBA/ポケットモンスター ルビー.png',
      'GB/Dr. Mario [!].png',
      'GB/Same Name.png',
      'GB/Tetris (World) (Rev 1).png',
      'GBC/Pokémon Gold (NFD).png',
      'GBC/Same Name.png',
    ]);
    const byName = new Map(entries.map((e) => [e.name, text(e.data)]));
    expect(byName.get('GBA/Pokemon - Emerald Version (USA, Europe).png')).toBe(
      'png GBA/Pokemon - Emerald Version (USA, Europe) label=bytes:EMERALD-LABEL shell=-',
    );
    expect(byName.get('GB/Same Name.png')).toBe('png GB/Same Name label=none shell=-');
    expect(byName.get('GBC/Same Name.png')).toBe('png GBC/Same Name label=text shell=-');
    expect(byName.get('GB/Dr. Mario [!].png')).toMatch(/shell=\{"outline":"rounded","colour":"cc0000"/);
    expect(report).toEqual({ written: 8, skipped: [], warnings: [] });
    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(workers[0]!.terminated).toBe(true);
  });

  it('gives the same bytes twice', async () => {
    const a = setup(views, { emerald: bytesOf('E') });
    const b = setup([...views].reverse(), { emerald: bytesOf('E') });
    await a.exporter.downloadImages(views, DEFAULT_SETTINGS, () => {});
    await b.exporter.downloadImages([...views].reverse(), DEFAULT_SETTINGS, () => {});
    expect(sameBytes(a.opened[0]!.bytes(), b.opened[0]!.bytes())).toBe(true);
  });

  it('skips a cart that fails to render or whose label is gone, and writes the rest', async () => {
    const vs = [
      view(rom('GB', 'Good')),
      view(rom('GB', 'Broken')),
      view(rom('GB', 'Lost Label'), art('missing')),
    ];
    const { exporter, opened } = setup(vs, {}, { fail: (s) => s === 'Broken' });
    const progress: { done: number; total: number }[] = [];
    const report = await exporter.downloadImages(vs, DEFAULT_SETTINGS, (p) => progress.push(p));
    expect(readZip(opened[0]!.bytes()).map((e) => e.name)).toEqual(['GB/Good.png']);
    expect(report.written).toBe(1);
    expect(report.skipped).toEqual([
      { id: 'GB/Lost Label', reason: "couldn't read its label: no blob missing" },
      { id: 'GB/Broken', reason: "couldn't render: the renderer gave up" },
    ]);
    expect(progress.at(-1)).toEqual({ done: 3, total: 3 });
  });

  it('warns about names that differ only by case', async () => {
    const vs = [view(rom('GB', 'Tetris')), view(rom('GB', 'TETRIS'))];
    const { exporter } = setup(vs);
    const report = await exporter.downloadImages(vs, DEFAULT_SETTINGS, () => {});
    expect(report.written).toBe(2);
    expect(report.warnings).toEqual([
      expect.stringMatching(/GB\/TETRIS\.png and GB\/Tetris\.png differ only in case/),
    ]);
  });

  it('does not open a file for an empty selection', async () => {
    const { exporter, opened } = setup([]);
    const report = await exporter.downloadImages([], DEFAULT_SETTINGS, () => {});
    expect(opened).toEqual([]);
    expect(report.warnings).toEqual(['No carts are selected.']);
  });

  it('cancels: the file is discarded and the worker stopped', async () => {
    const ctl = new AbortController();
    const { exporter, opened, workers } = setup(views, { emerald: bytesOf('E') });
    const job = exporter.downloadImages(
      views,
      DEFAULT_SETTINGS,
      (p) => {
        if (p.done === 2) ctl.abort();
      },
      ctl.signal,
    );
    await expect(job).rejects.toThrow();
    expect(opened[0]!.state).toBe('aborted');
    expect(workers[0]!.terminated).toBe(true);
  });

  it('reports a worker that cannot load the renderer', async () => {
    const vs = [view(rom('GB', 'A'))];
    const { save, opened } = recordingSave();
    const exporter = createExporter({
      store: fakeStore(vs, {}),
      render: { png: async () => new Uint8Array() },
      createWorker: () =>
        new FakeWorker(async () => {
          throw new Error('The renderer is not built into this site.');
        }),
      save,
    });
    await expect(exporter.downloadImages(vs, DEFAULT_SETTINGS, () => {})).rejects.toThrow(
      'The renderer is not built into this site.',
    );
    expect(opened[0]!.state).toBe('aborted');
  });
});

describe('downloadPng', () => {
  it('saves one cart as <stem>.png', async () => {
    const v = view(rom('GBC', 'Zelda: Oracle [v1.0].x'), art('z'));
    const { exporter, opened, render } = setup([v], { z: bytesOf('Z') });
    await exporter.downloadPng(v, DEFAULT_SETTINGS);
    expect(opened[0]).toMatchObject({
      name: 'Zelda: Oracle [v1.0].x.png',
      type: 'image/png',
      state: 'closed',
    });
    expect(text(opened[0]!.bytes())).toBe(describeSpec(render.png.mock.calls[0]![0]));
  });

  it('discards the file when rendering fails', async () => {
    const v = view(rom('GB', 'Broken'));
    const { exporter, opened } = setup([v], {}, { fail: () => true });
    await expect(exporter.downloadPng(v, DEFAULT_SETTINGS)).rejects.toThrow('the renderer gave up');
    expect(opened[0]!.state).toBe('aborted');
  });
});

describe('downloadLabels', () => {
  it('zips cart_shell.txt and each stored label byte for byte', async () => {
    const png = (s: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...bytesOf(s)]);
    const vs = [
      view(rom('GBA', 'Pokemon - Emerald Version (USA, Europe)'), art('e', 'online')),
      view(rom('GB', 'Dr. Mario [!]'), art('d', 'sd-import')),
      view(rom('GBC', 'Pokémon Gold'), art('g')),
      view(rom('GB', 'Tetris'), { kind: 'text' }),
      view(rom('GB', 'Kirby')),
    ];
    const blobs = { e: png('emerald'), d: png('mario'), g: png('gold') };
    const { exporter, opened } = setup(vs, blobs, {
      library: { userShells: '# card\nKirby = notched 000000 solid\n' },
      edits: new Map([
        ['Kirby', { shell: 'default' }],
        ['Tetris', { shell: { outline: 'rounded', colour: '00aa00', finish: 'glitter' } }],
      ]),
      imported: [{ library: 'SD', lookup: 'GB/tetris.png', name: 'tetris.png', blob: 'old' }],
    });
    const report = await exporter.downloadLabels('SD', () => {});
    expect(opened[0]).toMatchObject({ name: LABELS_ZIP_NAME, state: 'closed' });
    const entries = readZip(opened[0]!.bytes());
    expect(entries.map((e) => e.name)).toEqual([
      'Labels/cart_shell.txt',
      'Labels/GBA/Pokemon - Emerald Version (USA, Europe).png',
      'Labels/GB/Dr. Mario [!].png',
      'Labels/GBC/Pokémon Gold.png',
    ]);
    expect(text(entries[0]!.data)).toBe('# card\nTetris = rounded 00aa00 glitter\n');
    expect(sameBytes(entries[1]!.data, blobs.e)).toBe(true);
    expect(sameBytes(entries[2]!.data, blobs.d)).toBe(true);
    expect(sameBytes(entries[3]!.data, blobs.g)).toBe(true);
    expect(entries.some((e) => e.name.startsWith('App/'))).toBe(false);
    expect(report.written).toBe(4);
    expect(report.warnings).toEqual([
      expect.stringMatching(/^GB\/Tetris: the card still has Labels\/GB\/tetris\.png/),
      expect.stringMatching(/1 label file name has non-ASCII characters \(Pokémon Gold\.png\)/),
    ]);
  });

  it('opens no file when there is nothing to write', async () => {
    const vs = [view(rom('GB', 'Tetris'), { kind: 'text' })];
    const { exporter, opened } = setup(vs);
    const report = await exporter.downloadLabels('SD', () => {});
    expect(opened).toEqual([]);
    expect(report).toEqual({
      written: 0,
      skipped: [],
      warnings: ['Nothing to export: no labels or shell changes.'],
    });
  });

  it('reports a label whose bytes are gone and writes the rest', async () => {
    const vs = [view(rom('GB', 'A'), art('gone')), view(rom('GB', 'B'), art('b'))];
    const { exporter, opened } = setup(vs, { b: bytesOf('B') });
    const report = await exporter.downloadLabels('SD', () => {});
    expect(readZip(opened[0]!.bytes()).map((e) => e.name)).toEqual(['Labels/GB/B.png']);
    expect(report.skipped).toEqual([{ id: 'GB/A', reason: "couldn't read its label: no blob gone" }]);
  });
});
