import { describe, expect, it } from 'vitest';
import { limiter } from './limiter';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('limiter', () => {
  it('never runs more than n at once, and runs everything in order', async () => {
    const limit = limiter(4);
    let active = 0;
    let peak = 0;
    const started: number[] = [];
    const tasks = Array.from({ length: 30 }, (_, i) =>
      limit(async () => {
        started.push(i);
        active++;
        peak = Math.max(peak, active);
        for (let k = 0; k < (i % 3) + 1; k++) await tick();
        active--;
        if (i % 7 === 0) throw new Error(`task ${i}`);
        return i;
      }),
    );
    const settled = Promise.allSettled(tasks);
    // A newcomer arriving while queued tasks are being handed slots must not jump in.
    await tick();
    const late = limit(async () => {
      active++;
      peak = Math.max(peak, active);
      await tick();
      active--;
      return 'late';
    });
    const results = [...(await settled), ...(await Promise.allSettled([late]))];
    expect(peak).toBe(4);
    expect(started).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(5);
    expect(results.at(-1)).toEqual({ status: 'fulfilled', value: 'late' });
  });

  it('frees the slot of a task that throws synchronously', async () => {
    const limit = limiter(1);
    await expect(
      limit(() => {
        throw new Error('sync');
      }),
    ).rejects.toThrow('sync');
    expect(await limit(async () => 'next')).toBe('next');
  });
});
