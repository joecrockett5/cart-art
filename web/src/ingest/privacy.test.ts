import { describe, expect, it } from 'vitest';
import { looksPrivate } from './privacy';

const GiB = 1024 ** 3;
const est = (quota: number | undefined) => () => Promise.resolve({ quota, usage: 0 });

describe('looksPrivate', () => {
  it('reads Chromium off the record (3 GiB quota) as private and a normal profile (10 GiB) as not', async () => {
    // Measured with Chrome for Testing 153: heap limit 3.76e9; quota 3 GiB off the record, 10 GiB in a profile.
    expect(await looksPrivate({ estimate: est(3 * GiB), heapLimit: 3.76e9 })).toBe(true);
    expect(await looksPrivate({ estimate: est(10 * GiB), heapLimit: 3.76e9 })).toBe(false);
  });

  it('falls back to a 1 GiB heap limit', async () => {
    expect(await looksPrivate({ estimate: est(1.5 * GiB) })).toBe(true);
    expect(await looksPrivate({ estimate: est(3 * GiB) })).toBe(false);
  });

  it('says not private when it cannot tell', async () => {
    expect(await looksPrivate({})).toBe(false);
    expect(await looksPrivate({ estimate: est(undefined), heapLimit: 4e9 })).toBe(false);
    expect(await looksPrivate({ estimate: () => Promise.reject(new Error('no')), heapLimit: 4e9 })).toBe(
      false,
    );
  });
});
