// At most `n` tasks at once, the rest queued in order (Cart Studio's `limiter(4)`, docs/research/04 §5.4).
// Every request to the art host goes through one shared limiter, the WebP → PNG pair included.

export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

export function limiter(n: number): Limiter {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    // A finishing task hands its slot straight to the next in the queue, so a newcomer can't slip in between.
    if (active >= n) await new Promise<void>((go) => queue.push(go));
    else active++;
    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}
