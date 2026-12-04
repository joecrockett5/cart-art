import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, OUTPUT_SIZE, OUTPUT_SIZES, outputSize } from './types';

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
