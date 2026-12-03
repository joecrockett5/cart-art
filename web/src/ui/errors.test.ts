import { describe, expect, it } from 'vitest';
import { describeError, noMatchText, noRomsText, storageUnavailableText } from './errors';

describe('describeError', () => {
  it('names a full disk from the DOMException or from Worker text', () => {
    const quota = new DOMException('Quota exceeded.', 'QuotaExceededError');
    expect(describeError(quota)).toMatch(/^There's no room left to save this.*\(Quota exceeded\.\)$/);
    expect(describeError('QuotaExceededError: the quota has been exceeded.')).toMatch(/^There's no room/);
  });

  it('says a missing file may have moved', () => {
    expect(describeError(new DOMException('gone', 'NotFoundError'))).toMatch(/moved, renamed or deleted/);
  });

  it('passes anything else through', () => {
    expect(describeError(new Error('render worker failed: boom'))).toBe('render worker failed: boom');
  });
});

describe('storageUnavailableText', () => {
  it('tells a full disk from storage that is switched off', () => {
    expect(storageUnavailableText(new DOMException('q', 'QuotaExceededError'))).toMatch(/is full/);
    expect(storageUnavailableText(new DOMException('no', 'InvalidStateError'))).toMatch(/Private windows/);
  });
});

describe('noRomsText', () => {
  it('says nothing was found in an empty folder', () => {
    expect(noRomsText([])).toEqual({ heading: 'No ROMs found', lines: [] });
  });

  it('says the ROMs are zipped, and how many other files were skipped', () => {
    const r = noRomsText([
      { path: 'Roms/GBA/a.zip', reason: 'zipped' },
      { path: 'Roms/GBA/b.7z', reason: 'zipped' },
      { path: 'Roms/GBA/notes.txt', reason: 'unknown-extension' },
    ]);
    expect(r.heading).toBe('No ROMs this app can use');
    expect(r.lines[0]).toMatch(/^The 2 ROMs here are zipped.*Unzip them/);
    expect(r.lines[1]).toMatch(/^One other file was skipped/);
  });
});

describe('noMatchText', () => {
  it('repeats the search and the systems shown', () => {
    expect(noMatchText({ systems: new Set(), text: ' zelda ' })).toBe('No carts match “zelda”.');
    expect(noMatchText({ systems: new Set(['GB', 'GBC'] as const), text: 'zelda' })).toBe(
      'No GB or GBC carts match “zelda”.',
    );
    expect(noMatchText({ systems: new Set(['GBA'] as const), text: '' })).toBe(
      'No GBA carts in this folder.',
    );
  });
});
