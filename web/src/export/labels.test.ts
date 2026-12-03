import { describe, expect, it } from 'vitest';
import type { ImportedLabelRecord, LibraryRecord } from '../store/schema';
import type { LabelState, ShellChoice, ShellEdit } from '../types';
import { rom, view } from './fixtures.testing';
import { NOT_KEY_OK, buildCartShell, planLabels, type LabelsInput } from './labels';

const red: ShellChoice = { outline: 'rounded', colour: 'cc0000', finish: 'solid' };
const teal: ShellChoice = { outline: 'notched', colour: '00aaaa', finish: 'clear' };
const art = (ref: string, origin: 'sd-import' | 'upload' | 'online' = 'upload'): LabelState => ({
  kind: 'art',
  origin,
  original: `${ref}-original`,
  art: ref,
});

function lib(extra: Partial<LibraryRecord> = {}): LibraryRecord {
  return { id: 'SD', layout: 'onion', openedAt: 0, skipped: [], ...extra };
}

function imported(system: string, name: string, blob = `card-${name}`): ImportedLabelRecord {
  return { library: 'SD', lookup: `${system}/${name.toLowerCase()}`, name, blob };
}

function input(over: Partial<LabelsInput>): LabelsInput {
  return { library: lib(), views: [], shellEdits: new Map(), importedLabels: [], ...over };
}

describe('buildCartShell', () => {
  const user =
    '# my shells\nZelda = notched ff0000 clear\nMario=rounded 00ff00 solid\nKeep Me = rounded 123456 glitter\n';

  it('writes a choice in place and appends a new key', () => {
    const out = buildCartShell(user, '', [
      { key: 'Zelda', edit: { shell: teal } },
      { key: 'Tetris', edit: { shell: red } },
    ]);
    expect(out).toBe(
      '# my shells\nZelda = notched 00aaaa clear\nMario=rounded 00ff00 solid\nKeep Me = rounded 123456 glitter\n' +
        'Tetris = rounded cc0000 solid\n',
    );
  });

  it("'default' writes auto when the system file has the key, else removes the line", () => {
    const system = 'Mario = rounded 112233 solid\n';
    const out = buildCartShell(user, system, [
      { key: 'Zelda', edit: { shell: 'default' } },
      { key: 'Mario', edit: { shell: 'default' } },
    ]);
    expect(out).toBe('# my shells\nMario = auto\nKeep Me = rounded 123456 glitter\n');
  });

  it("'default' for a key only the system file has appends auto", () => {
    expect(
      buildCartShell('', 'Wario = notched 445566 solid\n', [{ key: 'Wario', edit: { shell: 'default' } }]),
    ).toBe('Wario = auto\n');
    expect(buildCartShell('', '', [{ key: 'Wario', edit: { shell: 'default' } }])).toBe('');
  });

  it('matches the system key by NFC and replaces an NFD spelling in the user file', () => {
    const nfd = 'Pokémon';
    const nfc = 'Pokémon';
    const out = buildCartShell(`${nfd} = rounded 000000 solid\n`, `${nfd} = rounded 111111 solid\n`, [
      { key: nfc, edit: { shell: 'default' } },
    ]);
    expect(out).toBe(`${nfc} = auto\n`);
  });

  it('leaves the file as it was when nothing is edited', () => {
    expect(buildCartShell(user, '', [])).toBe(user);
  });
});

describe('planLabels', () => {
  it('writes every art label under Labels/<SYS>/<stem>.png, in platform-then-stem order', () => {
    const views = [
      view(rom('GBC', 'Zelda DX'), art('z')),
      view(rom('GB', 'Tetris'), { kind: 'text' }),
      view(rom('GBA', 'Pokemon - Emerald Version (USA, Europe)'), art('e', 'online')),
      view(rom('GB', 'Dr. Mario (World) [!]'), art('d', 'sd-import')),
      view(rom('GBA', 'Advance Wars'), undefined),
      view(rom('GB', 'Kirby'), { kind: 'none' }),
    ];
    const plan = planLabels(input({ views }));
    expect(plan.files).toEqual([
      {
        id: 'GBA/Pokemon - Emerald Version (USA, Europe)',
        name: 'Labels/GBA/Pokemon - Emerald Version (USA, Europe).png',
        blob: 'e',
      },
      { id: 'GB/Dr. Mario (World) [!]', name: 'Labels/GB/Dr. Mario (World) [!].png', blob: 'd' },
      { id: 'GBC/Zelda DX', name: 'Labels/GBC/Zelda DX.png', blob: 'z' },
    ]);
    expect(plan.shellText).toBeNull();
    expect(plan.skipped).toEqual([]);
    expect(plan.warnings).toEqual([]);
  });

  it('never writes App/slot-mini', () => {
    const plan = planLabels(
      input({
        views: [view(rom('GB', 'A'), art('a'), red)],
        shellEdits: new Map([['A', { shell: red }]]),
      }),
    );
    for (const f of plan.files) expect(f.name.startsWith('Labels/')).toBe(true);
  });

  it('uses the same stem on two systems as two files', () => {
    const plan = planLabels(
      input({ views: [view(rom('GBC', 'Same'), art('c')), view(rom('GB', 'Same'), art('b'))] }),
    );
    expect(plan.files.map((f) => f.name)).toEqual(['Labels/GB/Same.png', 'Labels/GBC/Same.png']);
  });

  it("replaces the card's own file under its own spelling", () => {
    const plan = planLabels(
      input({
        views: [view(rom('GBA', 'Metroid Fusion'), art('new'))],
        importedLabels: [imported('GBA', 'METROID FUSION.PNG')],
      }),
    );
    expect(plan.files).toEqual([
      { id: 'GBA/Metroid Fusion', name: 'Labels/GBA/METROID FUSION.PNG', blob: 'new' },
    ]);
  });

  it('skips a second cart whose label name differs only by case', () => {
    const plan = planLabels(
      input({ views: [view(rom('GB', 'tetris'), art('a')), view(rom('GB', 'Tetris'), art('b'))] }),
    );
    expect(plan.files.map((f) => f.name)).toEqual(['Labels/GB/Tetris.png']);
    expect(plan.skipped).toEqual([{ id: 'GB/tetris', reason: expect.stringContaining('GB/Tetris') }]);
  });

  it('warns when a text or empty label meets a label file still on the card', () => {
    const plan = planLabels(
      input({
        views: [view(rom('GB', 'Tetris'), { kind: 'text' }), view(rom('GB', 'Kirby'), { kind: 'none' })],
        importedLabels: [imported('GB', 'Tetris.png'), imported('GB', 'kirby.png')],
      }),
    );
    expect(plan.files).toEqual([]);
    expect(plan.warnings).toEqual([
      expect.stringMatching(
        /^GB\/Kirby: the card still has Labels\/GB\/kirby\.png.*leave the label empty\.$/,
      ),
      expect.stringMatching(
        /^GB\/Tetris: the card still has Labels\/GB\/Tetris\.png.*show the text label\.$/,
      ),
    ]);
  });

  it('does not warn for an untouched cart (no label edit) that has a card file', () => {
    const plan = planLabels(
      input({ views: [view(rom('GB', 'Tetris'))], importedLabels: [imported('GB', 'Tetris.png')] }),
    );
    expect(plan.warnings).toEqual([]);
  });

  it('warns once about non-ASCII names, NFC or NFD', () => {
    const plan = planLabels(
      input({
        views: [
          view(rom('GB', 'Pokémon Red'), art('r')),
          view(rom('GBC', 'Pokémon Gold'), art('g')),
          view(rom('GBA', 'ポケモン'), art('p')),
          view(rom('GBA', 'Plain'), art('x')),
        ],
      }),
    );
    expect(plan.files.map((f) => f.name)).toEqual([
      'Labels/GBA/Plain.png',
      'Labels/GBA/ポケモン.png',
      'Labels/GB/Pokémon Red.png',
      'Labels/GBC/Pokémon Gold.png',
    ]);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toMatch(/^3 label file names have non-ASCII characters/);
    expect(plan.warnings[0]).toMatch(/NFC or NFD/);
  });

  describe('cart_shell.txt', () => {
    const edits = (pairs: [string, ShellEdit['shell']][]) =>
      new Map(pairs.map(([k, s]) => [k, { shell: s }]));

    it('edits the imported user file in platform-then-stem order and keeps untouched lines', () => {
      const plan = planLabels(
        input({
          library: lib({
            userShells: '# keep\nUntouched = notched 010203 solid\nZelda DX = rounded 000000 solid\n',
            systemShells: 'Kirby = rounded 445566 glitter\n',
          }),
          views: [
            view(rom('GBC', 'Zelda DX')),
            view(rom('GB', 'Kirby')),
            view(rom('GBA', 'Wario')),
            view(rom('GB', 'Wario')),
            view(rom('GB', 'Unedited')),
          ],
          shellEdits: edits([
            ['Zelda DX', teal],
            ['Kirby', 'default'],
            ['Wario', red],
            ['Not A Cart', red],
          ]),
        }),
      );
      expect(plan.shellText).toBe(
        '# keep\nUntouched = notched 010203 solid\nZelda DX = notched 00aaaa clear\n' +
          'Wario = rounded cc0000 solid\nKirby = auto\n',
      );
      expect(plan.skipped).toEqual([]);
    });

    it('starts from an empty file when the card had none', () => {
      const plan = planLabels(
        input({ views: [view(rom('GB', 'Kirby'))], shellEdits: edits([['Kirby', red]]) }),
      );
      expect(plan.shellText).toBe('Kirby = rounded cc0000 solid\n');
    });

    it("'default' without a system line removes the user line", () => {
      const plan = planLabels(
        input({
          library: lib({ userShells: 'Kirby = rounded 445566 glitter\nOther = rounded 000000 solid\n' }),
          views: [view(rom('GB', 'Kirby'))],
          shellEdits: edits([['Kirby', 'default']]),
        }),
      );
      expect(plan.shellText).toBe('Other = rounded 000000 solid\n');
    });

    it('skips and reports stems that can never have a line', () => {
      const bad = [' Leading', 'Trailing ', '#Hash', ';Semi', '[Bracket', 'a=b'];
      const plan = planLabels(
        input({
          views: [
            ...bad.map((s) => view(rom('GB', s))),
            view(rom('GBA', 'a=b')),
            view(rom('GB', 'Fine [!]')),
          ],
          shellEdits: edits([...bad.map((s) => [s, red] as [string, ShellChoice]), ['Fine [!]', red]]),
        }),
      );
      expect(plan.shellText).toBe('Fine [!] = rounded cc0000 solid\n');
      expect(plan.skipped.map((s) => s.id).sort()).toEqual(['GBA/a=b', ...bad.map((s) => `GB/${s}`)].sort());
      for (const s of plan.skipped) expect(s.reason).toBe(NOT_KEY_OK);
    });

    it('writes no shell file and says why when the user file was unreadable', () => {
      const plan = planLabels(
        input({
          library: lib({ userShellsUnreadable: true }),
          views: [view(rom('GB', 'Kirby'), art('k'))],
          shellEdits: edits([['Kirby', red]]),
        }),
      );
      expect(plan.shellText).toBeNull();
      expect(plan.files).toHaveLength(1);
      expect(plan.warnings).toEqual([
        expect.stringMatching(/isn't valid UTF-8, so shell changes were not exported/),
      ]);
    });

    it('writes no shell file when nothing was edited, even with an imported file', () => {
      const plan = planLabels(
        input({ library: lib({ userShells: 'A = auto\n' }), views: [view(rom('GB', 'A'))] }),
      );
      expect(plan.shellText).toBeNull();
    });
  });
});
