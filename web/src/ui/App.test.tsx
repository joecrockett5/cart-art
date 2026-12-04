// The app against the fakes: open a library, keyboard selection in the grid, the editor dialog's focus handling,
// the bulk shell edit and the fetch-replace confirmation.

import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createFakeServices } from './dev/fakeServices';

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  // jsdom has no canvas: the thumbnails and the preview are skipped quietly.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  if (typeof ImageData === 'undefined') {
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(
          readonly data: Uint8ClampedArray,
          readonly width: number,
          readonly height: number,
        ) {}
      },
    );
  }
  if (!URL.createObjectURL) URL.createObjectURL = () => 'blob:test';
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tick = (ms = 0) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

async function until<T>(fn: () => T | null | undefined | false, what: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const v = fn();
    if (v) return v;
    await tick(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const button = (name: string | RegExp) =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof name === 'string' ? b.textContent?.trim() === name : name.test(b.textContent ?? ''),
  );
const cell = (i: number) => document.querySelector<HTMLElement>(`[role="gridcell"][data-index="${i}"]`)!;
const selected = () =>
  [...document.querySelectorAll<HTMLElement>('[role="gridcell"][aria-selected="true"]')].map((c) =>
    Number(c.dataset.index),
  );

function key(target: Element, k: string, mods: KeyboardEventInit = {}) {
  return act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}

async function openLibrary() {
  const services = createFakeServices({ stepMs: 0, remembered: true, canPickDirectory: false });
  await act(() => render(<App services={services} />, root));
  const reopen = await until(() => button(/Reopen SDCARD/), 'the reopen button');
  await act(() => reopen.click());
  await until(() => document.querySelector('[role="grid"]'), 'the grid');
  return services;
}

describe('App', () => {
  it('starts on the empty state with the heading and an Open button', async () => {
    const services = createFakeServices({ stepMs: 0, canPickDirectory: false });
    await act(() => render(<App services={services} />, root));
    expect(document.querySelector('h1')?.textContent).toBe('slot cart art');
    expect(button('Open ROMs folder')).toBeTruthy();
    expect(button(/Reopen/)).toBeUndefined();
  });

  it('opens a library and lists the skipped files', async () => {
    await openLibrary();
    expect(document.body.textContent).toContain("2 zipped ROMs aren't supported yet");
    expect(document.querySelectorAll('[role="gridcell"]').length).toBeGreaterThan(10);
  });

  it('selects with the keyboard: arrows, Space, Shift+Space, Shift+arrow, Ctrl+A and Escape', async () => {
    await openLibrary();
    cell(0).focus();
    await key(cell(0), ' ');
    expect(selected()).toEqual([0]);
    await key(cell(0), 'ArrowRight');
    await key(cell(1), 'ArrowRight');
    expect(document.activeElement).toBe(cell(2));
    await key(cell(2), ' ', { shiftKey: true });
    expect(selected()).toEqual([0, 1, 2]);
    await key(cell(2), 'ArrowRight', { shiftKey: true });
    expect(selected()).toEqual([0, 1, 2, 3]);
    await key(cell(3), 'Escape');
    expect(selected()).toEqual([]);
    await key(cell(3), 'a', { ctrlKey: true });
    expect(selected().length).toBe(document.querySelectorAll('[role="gridcell"]').length);
    expect(document.body.textContent).toContain('41 selected');
  });

  it('Shift+click selects a range from the last click', async () => {
    await openLibrary();
    await act(() => cell(1).click());
    await act(() => {
      cell(4).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    expect(selected()).toEqual([1, 2, 3, 4]);
  });

  it('Enter opens the editor as a modal; Escape closes it and focus returns to the card', async () => {
    await openLibrary();
    cell(3).focus();
    // Drill Dozer's shell is locked, so the editor's first controls sit in a disabled fieldset and are skipped.
    await key(cell(3), 'Enter');
    const dialog = await until(() => document.querySelector<HTMLElement>('[role="dialog"]'), 'the editor');
    expect(document.getElementById('main-content')!.inert).toBe(true);
    expect(dialog.querySelector('h2')?.textContent).toBe('Drill Dozer (USA)');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await key(document.activeElement!, 'Escape');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.getElementById('main-content')!.inert).toBe(false);
    expect(document.activeElement).toBe(cell(3));
  });

  it('bulk edit applies a palette colour to every selected cart', async () => {
    const services = await openLibrary();
    const spy = vi.spyOn(services.store, 'setShells');
    cell(0).focus();
    await key(cell(0), ' ');
    await key(cell(0), 'ArrowRight', { shiftKey: true });
    await key(cell(1), 'ArrowRight', { shiftKey: true });
    await act(() => button('Colour…')!.click());
    const ruby = document.querySelector<HTMLButtonElement>('[aria-label="Pokémon Ruby, clear"]')!;
    await act(() => ruby.click());
    await until(
      () => spy.mock.calls.length > 0 && !document.querySelector('.bulk-shell[aria-busy="true"]'),
      'setShells',
    );
    // #Unlicensed Test Cart (index 0) can't have a shell line, so two keys are written.
    const keys = spy.mock.calls.flatMap((c) => c[1]);
    expect(keys).toHaveLength(2);
    expect(spy.mock.calls[0]![2]).toEqual({ shell: { outline: 'auto', colour: 'c2332e', finish: 'clear' } });
  });

  it('focus goes to the grid once a folder opens', async () => {
    await openLibrary();
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell', 'focus on the grid');
    expect(document.activeElement).toBe(cell(0));
  });

  it('bulk shell buttons do nothing while an edit runs, and keep focus', async () => {
    const services = await openLibrary();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = services.store.setShells.bind(services.store);
    const spy = vi.spyOn(services.store, 'setShells').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    cell(1).focus();
    await key(cell(1), ' ');
    await key(cell(1), 'ArrowRight', { shiftKey: true });
    const glitter = button('Glitter')!;
    glitter.focus();
    await act(() => glitter.click());
    await until(() => document.querySelector('.bulk-shell[aria-busy="true"]'), 'the busy state');
    expect(glitter.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(glitter);
    await act(() => button('Solid')!.click());
    await act(() => button('Default shell')!.click());
    release();
    await until(() => !document.querySelector('.bulk-shell[aria-busy="true"]'), 'the edit to finish');
    await tick(20);
    // One edit per group of carts that end up alike: every write is the Glitter edit, none the ignored clicks.
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    for (const c of spy.mock.calls) expect(c[2]).toMatchObject({ shell: { finish: 'glitter' } });
    expect(document.activeElement).toBe(glitter);
  });

  it('bulk download runs as a task; Done returns focus to the Download button', async () => {
    await openLibrary();
    cell(0).focus();
    await key(cell(0), ' ');
    await key(cell(0), 'ArrowRight', { shiftKey: true });
    const download = button('Download 2 PNGs')!;
    download.focus();
    await act(() => download.click());
    const done = await until(() => button('Done'), 'the result');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Saved 2 images');
    expect(document.activeElement).toBe(done);
    await act(() => done.click());
    await tick(5);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Download 2 PNGs'));
  });

  it('asks before an online label replaces an SD card label', async () => {
    const services = await openLibrary();
    await services.art.test('https://art.example.test/');
    // Advance Wars has an imported SD label.
    const idx = [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((c) =>
      c.getAttribute('aria-label')?.startsWith('Advance Wars'),
    )!.dataset.index!;
    cell(Number(idx)).focus();
    await key(cell(Number(idx)), 'Enter');
    await until(() => document.querySelector('[role="dialog"]'), 'the editor');
    await act(() => button('Fetch online')!.click());
    const use = await until(() => button('Use this label'), 'the fetched label');
    await act(() => use.click());
    const confirm = await until(() => document.querySelector('[role="alertdialog"]'), 'the confirmation');
    expect(confirm.textContent).toContain('label from your SD card');
    const setLabel = vi.spyOn(services.store, 'setLabel');
    await act(() => button('Replace')!.click());
    await until(() => setLabel.mock.calls.length > 0, 'setLabel');
    expect(setLabel.mock.calls[0]![2]).toMatchObject({ kind: 'art', origin: 'online' });
  });

  describe('error states', () => {
    const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent ?? '');
    const reopenClick = async () => {
      const b = await until(() => button(/Reopen SDCARD/), 'the reopen button');
      await act(() => b.click());
    };

    it("says when the browser won't store data", async () => {
      const services = createFakeServices({ stepMs: 0, canPickDirectory: false });
      const err = new DOMException('The operation is insecure.', 'SecurityError');
      services.store.getSettings = () => Promise.reject(err);
      services.store.lastLibrary = () => Promise.reject(err);
      await act(() => render(<App services={services} />, root));
      const text = await until(() => alerts().find((a) => a.includes('store data')), 'the storage alert');
      expect(text).toContain('Private windows in some browsers do this');
      expect(text).toContain('The operation is insecure.');
      expect(alerts()).toHaveLength(1);
      expect(button('Reload the page')).toBeTruthy();
    });

    it("says once when the renderer didn't start", async () => {
      const services = createFakeServices({ stepMs: 0, remembered: true, canPickDirectory: false });
      services.render.headerFacts = () => Promise.reject(new Error('WebAssembly.instantiate(): bad magic'));
      await act(() => render(<App services={services} />, root));
      await reopenClick();
      const text = await until(
        () => alerts().find((a) => a.includes("can't be drawn")),
        'the renderer alert',
      );
      expect(text).toContain('bad magic');
      expect(alerts().filter((a) => a.includes("can't be drawn"))).toHaveLength(1);
    });

    it('offers the picker when a remembered folder is refused', async () => {
      const services = createFakeServices({ stepMs: 0, remembered: true, canPickDirectory: false });
      services.ingest.reopen = () => Promise.resolve(false);
      await act(() => render(<App services={services} />, root));
      await reopenClick();
      const text = await until(() => alerts()[0], 'the alert');
      expect(text).toContain("The browser didn't give access to SDCARD again");
      expect(button('Choose the folder…')).toBeTruthy();
      expect(button('Retry')).toBeUndefined();
      expect(button('Open ROMs folder')).toBeTruthy();
    });

    it('says a remembered folder that is gone may have moved', async () => {
      const services = createFakeServices({ stepMs: 0, remembered: true, canPickDirectory: false });
      services.ingest.reopen = () =>
        Promise.reject(new Error('A requested file or directory could not be found.'));
      await act(() => render(<App services={services} />, root));
      await reopenClick();
      const text = await until(() => alerts()[0], 'the alert');
      expect(text).toContain("SDCARD can't be read any more: it may have been moved, renamed or deleted");
      expect(button('Choose the folder…')).toBeTruthy();
    });

    it("leaves the progress screen when the opened library can't be loaded", async () => {
      const services = createFakeServices({ stepMs: 0, remembered: true, canPickDirectory: false });
      services.store.load = () => Promise.reject(new DOMException('Quota exceeded.', 'QuotaExceededError'));
      await act(() => render(<App services={services} />, root));
      await reopenClick();
      const text = await until(() => alerts()[0], 'the alert');
      expect(text).toContain("SDCARD was read but couldn't be loaded. There's no room left to save this");
      expect(button('Open ROMs folder')).toBeTruthy();
    });

    it('says what failed when a download stops part-way', async () => {
      const services = await openLibrary();
      services.exporter.downloadImages = () =>
        Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'));
      cell(0).focus();
      await key(cell(0), ' ');
      await act(() => button(/^Download 1 PNG/)!.click());
      const done = await until(() => button('Done'), 'the result');
      const dialog = done.closest('[role="dialog"]')!;
      expect(dialog.textContent).toContain("The zip wasn't saved.");
      expect(dialog.textContent).toContain('the part already written was discarded');
      expect(dialog.querySelector('[role="status"]')!.textContent).toBe("The zip wasn't saved.");
    });
  });

  describe('opening a whole SD card (DECISIONS D17)', () => {
    const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent ?? '');
    const dirEntry = (name: string) =>
      ({ name, isDirectory: true, isFile: false }) as unknown as FileSystemEntry;
    function drop(target: Element, items: { kind: string; webkitGetAsEntry(): FileSystemEntry | null }[]) {
      return act(() => {
        for (const type of ['dragenter', 'dragover', 'drop']) {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'dataTransfer', {
            value: { types: ['Files'], items, dropEffect: 'none' },
          });
          target.dispatchEvent(ev);
        }
      });
    }

    it('says why when the folder upload gives no files', async () => {
      const services = createFakeServices({ stepMs: 0, canPickDirectory: false });
      await act(() => render(<App services={services} />, root));
      const input = document.querySelector('[data-testid="folder-input"]')!;
      await act(() => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const text = await until(() => alerts()[0], 'the alert');
      expect(text).toContain('Firefox and Safari do that with a whole SD card');
      expect(text).toContain('Drag the SD card onto this page instead.');
      expect(button('Open ROMs folder')).toBeTruthy();
    });

    it('opens a dropped folder, and says when it was the card’s Roms folder', async () => {
      const services = createFakeServices({ stepMs: 0, canPickDirectory: false });
      const dropped: FileSystemEntry[][] = [];
      const fakeOpen = services.ingest.openDropped.bind(services.ingest);
      services.ingest.openDropped = (entries, onEvent) => {
        dropped.push(entries);
        return fakeOpen(entries, (e) => onEvent(e.type === 'ready' ? { ...e, romsFolder: true } : e));
      };
      await act(() => render(<App services={services} />, root));
      const start = document.querySelector('.start')!;
      expect(start.textContent).toContain('drag the SD card');
      const roms = dirEntry('Roms');
      await drop(start, [{ kind: 'file', webkitGetAsEntry: () => roms }]);
      await until(() => document.querySelector('[role="grid"]'), 'the grid');
      expect(dropped).toEqual([[roms]]);
      const notice = document.querySelector('[aria-label="Labels and shells not read"]')!;
      expect(notice.textContent).toContain('This is the SD card’s Roms folder');
      await act(() => notice.querySelector('button')!.click());
      expect(document.querySelector('[aria-label="Labels and shells not read"]')).toBeNull();
    });

    it('says so when what was dropped is no file or folder', async () => {
      const services = createFakeServices({ stepMs: 0, canPickDirectory: false });
      await act(() => render(<App services={services} />, root));
      await drop(document.querySelector('.start')!, [{ kind: 'file', webkitGetAsEntry: () => null }]);
      const text = await until(() => alerts()[0], 'the alert');
      expect(text).toContain('Nothing that was dropped is a folder or file.');
    });
  });
});
