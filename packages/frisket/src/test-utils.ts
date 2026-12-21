/* A test of how work grows with its input, in place of a bound on its time,
   which a busy machine passes without any regression: the whole suite run
   twice side by side took 1,210 to 1,732 ms for readers bound to 1,000 ms.
   Both sizes run in the same test, so a slow machine slows them alike. Work
   that grows linearly takes about 16 times as long at 16 times the input, and
   quadratic work about 256 times, so 64 tells one from the other. */

/** How many times the input grows from the small run to the large. */
export const SCALE = 16;

/** The most a linear reader may grow at {@link SCALE} times the input. */
export const MAX_GROWTH = 64;

const RUNS = 7;

const MIN_RUNS = 3;

/**
 * How many times longer `work(SCALE)` takes than `work(1)`, the fastest of a few runs at each size,
 * after one to warm up, so a pause from the machine or the garbage collector in one run does not
 * count.
 *
 * A busy machine still slows a long run more than a short one, since a run longer than the
 * scheduler's turn waits for other work in the middle: three suites run side by side measured a
 * linear reader at 71 to 85 when the small size ran once, in about 2 ms against 38 ms. So the small
 * size runs {@link SCALE} times in a row, as long as linear work at the large size takes, and the
 * sizes take turns, so a stretch of load slows both alike. It stops once the growth is within
 * {@link MAX_GROWTH} after {@link MIN_RUNS} turns, since more runs only lower the fastest.
 *
 * @param work - The work at `scale` times its smallest input, which checks its own result.
 */
export async function growth(work: (scale: number) => unknown): Promise<number> {
  const timed = async (scale: number, times: number): Promise<number> => {
    const start = performance.now();

    for (let time = 0; time < times; time++) {
      // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
      await work(scale);
    }

    return performance.now() - start;
  };

  await timed(1, SCALE);
  await timed(SCALE, 1);

  let small = Number.POSITIVE_INFINITY;
  let large = Number.POSITIVE_INFINITY;

  for (let run = 0; run < RUNS && (run < MIN_RUNS || large / small >= MAX_GROWTH); run++) {
    // oxlint-disable-next-line no-await-in-loop -- as above
    small = Math.min(small, (await timed(1, SCALE)) / SCALE);
    // oxlint-disable-next-line no-await-in-loop -- as above
    large = Math.min(large, await timed(SCALE, 1));
  }

  return large / small;
}

/** A source of random choices, the same for the same seed. */
export interface Random {
  /** A whole number from 0 to below `below`. */
  below(below: number): number;
  /** One of `items`. */
  pick<T>(items: readonly T[]): T;
}

/**
 * The random choices of `seed`, by Mulberry32, so a property test that fails on a seed fails on it
 * again, and its message names the seed to reproduce it.
 */
export function seeded(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;

    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  return {
    below: (below) => Math.floor(next() * below),
    pick: (items) => items[Math.floor(next() * items.length)]!,
  };
}
