import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, OUTPUT_SIZE, OUTPUT_SIZES, backgroundColour, outputSize } from './types';

describe('outputSize', () => {
  it('keeps the offered sizes, largest first, with 1000 the default', () => {
    expect(OUTPUT_SIZES[0]).toBe(OUTPUT_SIZE);
    expect(DEFAULT_SETTINGS.sizePx).toBe(OUTPUT_SIZE);
    expect([...OUTPUT_SIZES].sort((a, b) => b - a)).toEqual(OUTPUT_SIZES);
    for (const s of OUTPUT_SIZES) expect(outputSize(s)).toBe(s);
  });

  it('snaps anything else to the nearest offered size, or 1000', () => {
    expect(outputSize(510)).toBe(512);
    expect(outputSize(5000)).toBe(1000);
    expect(outputSize(1)).toBe(200);
    expect(outputSize(undefined)).toBe(1000);
    expect(outputSize('512')).toBe(1000);
    expect(outputSize(Number.NaN)).toBe(1000);
  });
});

describe('backgroundColour', () => {
  it('is transparent by default and for empty text', () => {
    expect(DEFAULT_SETTINGS.background).toBe('');
    expect(backgroundColour('')).toBe('');
    expect(backgroundColour('  ')).toBe('');
    expect(backgroundColour('#')).toBe('');
  });

  it('reads six or three hex digits, with or without #, as #rrggbb in lower case', () => {
    expect(backgroundColour('#1A2b3C')).toBe('#1a2b3c');
    expect(backgroundColour(' ffffff ')).toBe('#ffffff');
    expect(backgroundColour('#F80')).toBe('#ff8800');
    expect(backgroundColour('abc')).toBe('#aabbcc');
  });

  it('rejects anything else', () => {
    for (const bad of ['red', '#12345', '#1234567', '#12345g', '##ffffff', 'rgb(0,0,0)'])
      expect(backgroundColour(bad), bad).toBeNull();
    expect(backgroundColour(undefined)).toBeNull();
    expect(backgroundColour(0xffffff)).toBeNull();
  });
});
